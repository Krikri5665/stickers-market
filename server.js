'use strict';
/*
 * STICKERS MARKET — real backend, zero npm dependencies (Node >= 18).
 * Data: JSON file in DATA_DIR (default ./data), atomic writes.
 * Telegram token: only from env TELEGRAM_BOT_TOKEN, never sent to frontend.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('./lib/core');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const ADMIN_KEY = process.env.ADMIN_KEY || '';
let remoteSaveTimer = null;
let remoteSaveInFlight = false;
let remoteSavePending = false;
fs.mkdirSync(MEDIA_DIR, { recursive: true });

// ---------- DB ----------
function seed() {
  return {
    packs: [{
      id: 'bachelor_26_ua', shortName: 'bachelor_26_ua', title: 'Холостяк 2026', titleEn: 'The Bachelor 2026',
      desc: 'Романтика з трояндою: «Це тобі», «Кохаю», «Погуляємо?»',
      descEn: 'Romance with a rose: “This is for you”, “Love you”, “Shall we go for a walk?”',
      type: 'stickers', theme: 'love', language: 'uk', author: 'Кря', price: 0,
      url: 'https://t.me/addstickers/bachelor_26_ua', count: 17,
      logo: '/seed/bachelor-logo.webp',
      examples: [
        { file: '/seed/bachelor-1.webp', emoji: '🎄' },
        { file: '/seed/bachelor-2.webp', emoji: '🌹' },
        { file: '/seed/bachelor-3.webp', emoji: '🌹' },
      ],
      tags: core.generateTags({ title: 'Холостяк 2026', theme: 'love', type: 'stickers', language: 'uk' }),
      ownerDevice: null, clicks: 0, createdAt: '2026-12-20T00:00:00.000Z',
    }],
    ratings: [],   // {packId, device, stars, at}
    users: {},     // device -> {name, lang, opened:[packId], createdAt}
    opens: [],     // {packId, device, at}
  };
}
let db;
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
catch { db = seed(); }
// Migration for DBs created before desc/titleEn existed (e.g. live Render).
for (const p of db.packs || []) {
  if (p.id === 'bachelor_26_ua') {
    if (!p.titleEn) p.titleEn = 'The Bachelor 2026';
    if (!p.desc) p.desc = 'Романтика з трояндою: «Це тобі», «Кохаю», «Погуляємо?»';
    if (!p.descEn) p.descEn = 'Romance with a rose: “This is for you”, “Love you”, “Shall we go for a walk?”';
  }
  if (p.desc === undefined) p.desc = '';
}
function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DB_FILE);
  queueRemoteSave();
}
// ---------- Persistent storage (Supabase Free) ----------
// Render's free disk resets on every deploy, so when SUPABASE_URL and
// SUPABASE_SERVICE_KEY are set the whole DB JSON also lives in a Supabase
// table app_state(id=1, data jsonb) and survives restarts/deploys.
// Media previews are re-fetched from Telegram on startup when missing.
function supabaseHeaders() {
  return { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY,
    'Content-Type': 'application/json' };
}
async function remoteLoad() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return false;
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/app_state?id=eq.1&select=data',
      { headers: supabaseHeaders() });
    if (!r.ok) { console.error('supabase load', r.status); return false; }
    const rows = await r.json();
    const data = rows && rows[0] && rows[0].data;
    if (data && Array.isArray(data.packs) && data.packs.length) {
      db = data;
      console.log('db loaded from Supabase, packs:', db.packs.length);
      return true;
    }
    console.log('supabase empty, seeding remote from local db');
    await remoteSaveNow(true);
    return false;
  } catch (e) { console.error('supabase load failed', e.message); return false; }
}
async function remoteSaveNow(force) {
  if ((!remoteReady && !force) || !SUPABASE_URL || !SUPABASE_KEY) return;
  if (remoteSaveInFlight) { remoteSavePending = true; return; }
  remoteSaveInFlight = true;
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/app_state', {
      method: 'POST',
      headers: { ...supabaseHeaders(), Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({ id: 1, data: db }),
    });
    if (!r.ok) console.error('supabase save', r.status, (await r.text()).slice(0, 200));
  } catch (e) { console.error('supabase save failed', e.message); }
  remoteSaveInFlight = false;
  if (remoteSavePending) { remoteSavePending = false; queueRemoteSave(); }
}
let remoteReady = false;
function queueRemoteSave() {
  if (!remoteReady || !SUPABASE_URL || !SUPABASE_KEY) return;
  clearTimeout(remoteSaveTimer);
  remoteSaveTimer = setTimeout(remoteSaveNow, 800);
}

// ---------- helpers ----------
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.webp':'image/webp', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.webm':'video/webm', '.tgs':'application/octet-stream', '.json':'application/json', '.ico':'image/x-icon' };
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 64 * 1024) { reject(new Error('too_big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new Error('bad_json')); } });
    req.on('error', reject);
  });
}
function deviceOf(req) {
  const d = String(req.headers['x-device-id'] || '').slice(0, 64);
  return /^[A-Za-z0-9_-]{8,64}$/.test(d) ? d : null;
}
function ensureUser(device) {
  if (!db.users[device]) db.users[device] = { name: 'Кря', lang: 'uk', opened: [], createdAt: new Date().toISOString() };
  return db.users[device];
}
const POPULARITY = {"animegirlfromkpi": 10029, "Lappland_and_Texas": 9159, "LowTension": 6538, "kawaiipeck": 6525, "LINE_ELISIA_BEST_CUTE_MOMENTS": 5391, "CruseSectPott_by_fStikBot": 4959, "jimin83838_by_fStikBot": 4487, "Eda538": 4205, "edaoqe_by_fStikBot": 4060, "LINE2_Cute_Little_Cat_Girl": 3841, "Fgkbts_by_fStikBot": 3667, "LINE2_Tsundere_Cat_Girl_Miyako": 3577, "LINE_ohanashi_stamp_couple": 2933, "Sad_Kyaru_chan": 2932, "LINE_A_little_girl_Alice_ENG": 2877, "sweetcouple2": 2826, "Rusian_by_fStikBot": 2168, "FootyDahlsPryse_by_fStikBot": 1910, "sallyface_reroro": 1864, "NyaChan": 1763, "lovemenyasticks": 1679, "YUIbyarchirai": 1655, "Arbuz_Lomtik": 1527, "Reabit_by_fStikBot": 1046, "Fairyhouse": 991, "MeriEvertKipe_by_fStikBot": 908, "efaoaq_by_fStikBot": 796, "Thanos_Squid_Game_by_fStikBot": 538, "HHeelloo_kkiittyy_by_fStikBot": 500, "Maevado_food_by_fStikBot": 490, "PropDeignSubs_by_fStikBot": 429, "sallyface_stickers": 359, "UkraineVK": 351, "animeshkabl_by_fStikBot": 314, "HelloCharlotte3": 305, "LakedMagsNoyau_by_fStikBot": 293, "SwealVeerHikes_by_fStikBot": 283, "SquidGame2Earth928B": 281, "MarleHoochSpa_by_fStikBot": 280, "SamfuHaesSmurs_by_fStikBot": 264, "lotsovlovemeow_by_fStikBot": 238, "eatssstt_by_fStikBot": 236, "HaulBittyKinas_by_fStikBot": 232, "Pray_for_Ukraine_by_fStikBot": 224, "G2U_by_fStikBot": 204, "Girlfriendlovers_by_fStikBot": 197, "Suchabad_by_fStikBot": 193, "YourBoyfriendGame": 190, "Food_3_by_fStikBot": 184, "mykissforyou": 180, "Kd4b4ea3431840c56741d_by_StickerStealRobot": 180, "v_k_u_s_n_o_by_fStikBot": 178, "AhegaoHentai": 178, "lovingforyou_by_fStikBot": 173, "foodtoday": 171, "SlavaUAUkraine": 170, "AnimeKiss222": 170, "lvu_snn_by_fStikBot": 169, "NarutoUI": 164, "Ukraine461_by_fStikBot": 160, "txtbeingtxtbyoliveska_by_fStikBot": 158, "FaynaUkraine_by_fStikBot": 156, "Shahablove": 156, "tmeanimesticks_by_fStikBot": 146, "Coffecoolcafe_by_fStikBot": 145, "KissesManga_by_fStikBot": 145, "EDAAAAAAAAAAAAAA_by_fStikBot": 141, "normik0_by_fStikBot": 136, "Jizha_Food_by_fStikBot": 135, "my_love_manga": 134, "Sherlockmemes_by_fStikBot": 132, "FRUITSniche_by_fStikBot": 129, "uameme": 127, "tartaletkaaaaaaa_by_fStikBot": 126, "hk1tty": 124, "lovelynavo": 124, "banderatop228_by_fStikBot": 122, "bangtanboyz7_by_fStikBot": 120, "khfxkrxx_by_fStikBot": 119, "Loveeeevevevevevve_by_fStikBot": 118, "MythUngumGroan_by_fStikBot": 116, "cute_eeeeee_by_fStikBot": 115, "chicken_artem_by_fStikBot": 115, "epicfacebyxd_by_fStikBot": 111, "Agatagavakrawna_by_fStikBot": 110, "S9ZGBP1_for_Yole3761_by_StickerlyImportBot": 108, "Happy_dey": 107, "RightCogDobra_by_fStikBot": 106, "kawaiicoreuwunyaaa_by_fStikBot": 105, "AnIMe4me": 105, "ukrainianbeer_by_fStikBot": 104, "Foodz1_by_fStikBot": 104, "LubovForMySerdenko_by_fStikBot": 103, "pa_4iHePZOEIVUjme8_by_fStikBot": 100, "Varying_Blue_Landfowl_by_fStikBot": 100, "Sally_art_by_fStikBot": 99, "soldatick_by_fStikBot": 98, "Animeeeef": 98, "Narototy_by_fStikBot": 98, "CallOfDutytg": 96, "HelloKittytt": 95, "SalFisherEarty928B_by_fStikBot": 95, "bennetgen_by_fStikBot": 93, "nichogoneznau_by_fStikBot": 92, "EditMilksMidst_by_fStikBot": 92, "foodcats_by_fStikBot": 91, "mercats_vk": 91, "cuteeeawww_by_fStikBot": 90, "Ukraine24army_by_fStikBot": 89, "ukrkohannya_by_fStikBot": 88, "SquidGameEarth928B2": 87, "ukrainskikrinzuli_by_fStikBot": 87, "weddingcakecookierun_by_fStikBot": 87, "Knig20by_by_fStikBot": 87, "UnitedWolf_by_fStikBot": 86, "squidgame2pack": 86, "rusniPizdaa": 85, "Couple_Bear_Pack_by_fStikBot": 83, "Sjidjdwl_by_fStikBot": 79, "CrashBts_by_fStikBot": 79, "Lovelovelovessss_by_fStikBot": 79, "whatswrongbbygirl8": 79, "HuntsKartsKnuts_by_fStikBot": 77, "doodlebabydog_by_fStikBot": 75, "WeirdBlueMosquito_by_fStikBot": 75, "Military_Feels_by_fStikBot": 75, "KnigCOD_by_fStikBot": 74, "Unchiesluv": 74, "CoupleMangaAnime_by_fStikBot": 74, "Sprites_TheVorusGamee_by_fStikBot": 73, "pinkypinkmymelody_by_fStikBot": 72, "SquidGameEarth928B": 72, "KurtdCobainn_by_fStikBot": 71, "summervibessea_by_fStikBot": 66, "ellapsodiauaisosplskemdall_by_fStikBot": 66, "GMC_GMC_by_fStikBot": 65, "furuba2019": 65, "YutaRal_by_fStikBot": 65, "TondoEauEdite_by_fStikBot": 64, "dupadupadupa_by_fStikBot": 64, "GastricSole_by_fStikBot": 64, "ukrainerain_by_fStikBot": 62, "runbysimba_by_fStikBot": 62, "AadrianaLimaa_by_fStikBot": 62, "jersey_couple": 61, "idgafpeoplebitch_by_fStikBot": 61, "PsychiatricOtter_by_fStikBot": 60, "bestfood5_by_fStikBot": 60, "BlitzPackOk_by_fStikBot": 60, "Kithellte_by_fStikBot": 59, "musicismyblood": 59, "jiiieswqprvt_by_fStikBot": 59, "Epic_Face_4Q": 59, "Ukraine462_by_fStikBot": 58, "Ukraine463_by_fStikBot": 58, "Troll_Face": 57, "Tvd_VIRUS_by_fStikBot": 56, "kittenhi": 55, "safone_tarahume_squid_game_by_ShizukiRobot": 55, "modaozushi": 55, "Manga_Vox": 55, "Ukrainmeme20_by_fStikBot": 54, "Jack415": 54, "Selmly_ney_by_fStikBot": 53, "Tanksnumber1_by_fStikBot": 53, "kissuz_by_Zominlik": 53, "relatablesmiles": 53, "sttaykidsbyukraine2_by_fStikBot": 52, "operation_name_pure_L_O_V_E": 52, "Sukuna_manga_Skayl1_by_fStikBot": 52, "DoppiomangafavoriteStickersBotstickers_by_fStikBot": 52, "CuteBoyXxyuji": 51, "Hybe_crash_by_fStikBot": 51, "LoveEveryThink_by_fStikBot": 51, "Stickers_My_Anime": 51, "Military_feels_2_by_fStikBot": 50, "NatutoHello_by_fStikBot": 50, "cutuminipupp_by_fStikBot": 49, "SUPERMEGAABSOLUT_by_fStikBot": 49, "Adorablebears_by_fStikBot": 49, "hcnone_art": 48, "Ukraine464_by_fStikBot": 48, "Militarypolitics_feels_by_fStikBot": 48, "banderass_by_fStikBot": 47, "Fionnaandcake_by_fStikBot": 47, "BloxFruits1": 46, "daytetank": 46, "Wwloveanzh_by_fStikBot": 46, "cuteem33_by_fStikBot": 46, "Baby_lovee_by_fStikBot": 45, "KissCuddle": 45, "rururoru_ua": 44, "lovetenderness_by_fStikBot": 44, "anime_2030": 44, "Alastor_manga": 44, "TrollFace18": 44, "TheWinterSoldier_by_fStikBot": 43, "operation_name_pure_L_O_V_E_2_0": 43, "BletSylvaTide_by_fStikBot": 43, "Girlscoupleinlive_by_fStikBot": 43, "MrUnknownSpaceSticsCouple_by_fStikBot": 42, "Sctoto_by_fStikBot": 42, "Miss_Art_by_fStikBot": 41, "aismrfruits_by_fStikBot": 41, "KurokonoBasketTetsuya_by_fStikBot": 41, "Associated_Purple_Porpoise_by_fStikBot": 41, "BTS_ARMY53": 41, "faceluv_by_fStikBot": 41, "SerialModelJ1_by_fStikBot": 41, "GoofYogisSand_by_fStikBot": 41, "MammySeaFairyCookie_by_fStikBot": 40, "MinecraftMeal": 40, "lightwieghtbaby_by_fStikBot": 40, "soldier_boy_pack_by_fStikBot": 40, "lyubovimilota_by_fStikBot": 40, "Agatagavana_by_fStikBot": 39, "BloxFruit5": 39, "voiny_ukrainy": 39, "wotruh": 39, "t_me_cutiexsx_by_fStikBot": 38, "Clown_Art_by_fStikBot": 38, "Ukrainian_Dengi": 38, "ILOVEYOUSOMUCHBABE_by_fStikBot": 38, "Heart_mlp": 38, "NarutoEarth928B9": 38, "NuttyJutLanch_by_fStikBot": 38, "naruto_life": 38, "bangtanthe_by_fStikBot": 37, "BT21forARMYs_by_fStikBot": 37, "Witch_Heart": 37, "gvfjkyjctfd_by_fStikBot": 37, "Meow_less_than_3nya_by_fStikBot": 37, "bluecirclefacebyverrmy_by_fStikBot": 37, "Emojifacestickxkysluv_by_TgEmodziBot": 37, "adoptmetradiks_by_fStikBot": 36, "BloksFrukt85": 36, "sertsya_by_fStikBot": 36, "heartpacka": 36, "romantically10": 36, "stickersmusicnewsua_by_fStikBot": 35, "kitttttens_by_fStikBot": 35, "meal1_by_fStikBot": 35, "sosososososososooso_by_fStikBot": 35, "cutecoupleskid_by_fStikBot": 35, "neko_girl_rainwixs_by_fStikBot": 35, "faceby": 35, "oceanua_by_fStikBot": 34, "ruski_korabil_idi_nahui": 34, "UA2022": 34, "Coffee_w_m_by_fStikBot": 34, "hugloves": 34, "Anime9448": 34, "Sally_Face_me": 34, "BirthdayCollectionxkysluv_by_TgEmodziBot": 33, "UKRAINEMILITARYY": 33, "GameEmojixkysluv_by_TgEmodziBot": 32, "Stray_Momo_Clementine_Doc_Zbaltazar_by_fStikBot": 32, "warriorcatssssss_by_fStikBot": 32, "BloxFruitSticker_by_fStikBot": 32, "bts_7fates_by_fStikBot": 32, "MystickersBts03_by_fStikBot": 32, "jhokEF_by_stickers_stealer_bot": 32, "narutoofficial": 32, "jkmtywqkbq_by_e4zybot": 32, "Animehgirl_by_fStikBot": 32, "kalmarsquid457canon_by_fStikBot": 31, "nunewandsea_by_TgEmodziBot": 31, "f_cb9xarkq_372924731_by_fStikBot": 31, "Djdjdff_by_fStikBot": 31, "IlovebySelina_by_fStikBot": 31, "animekisslol": 31, "Couple371": 31, "minato": 31, "oniontou4_by_fStikBot": 31, "pack_93d4d_by_TgEmodziBot": 31, "KawaiiEmoji1xkysluv_by_TgEmodziBot": 30, "Forestdetails_by_fStikBot": 30, "Pizza_tower_pon": 30, "BTS2024": 30, "Buckyhot_t_by_fStikBot": 30, "Ukrainmeme_by_fStikBot": 29, "Coupledur_by_fStikBot": 29, "Kkamang_couple_by_MoiStikiBot": 29, "WOW5576": 28, "NCTmemevee_by_fStikBot": 28, "Terffi_by_fStikBot": 28, "Tttyyyuuuiiioooppp_by_fStikBot": 28, "Ukraineluf_by_fStikBot": 28, "Izha149": 28, "flutterhy_girl_by_fStikBot": 28, "SquidGame": 27, "TheLegoMovie2Earth928B": 27, "ukrainian_money": 27, "SoldierOb": 27, "SoldierBOI": 27, "TitanKameraMen7": 27, "Star_models_by_fStikBot": 27, "Osiluwysv2_HelloNeighbor_by_TgEmodziBot": 26, "hochupitz_by_fStikBot": 26, "buterrka_by_fStikBot": 26, "Altronpro_by_fStikBot": 26, "Facerb_by_fStikBot": 26, "SQUIDGAME2TELEGRAMSTICKERSTG": 25, "Llllanaass_by_fStikBot": 25, "UkrFrazochky": 25, "LordVoldemort_Ukr": 25, "Football_teams_logo": 25, "anabolic_steroids_by_fStikBot": 25, "DajteTank43": 25, "Couple2psychena": 25, "Anime2849": 25, "Milgram_manga_by_fStikBot": 25, "UkrajinaUjarmlena": 24, "negrilla_premium_by_fStikBot": 24, "Elizlife_by_fStikBot": 24, "COUPLESTIK_by_fStikBot": 24, "Jersey_Couple_Animated_by_fStikBot": 24, "Anime3415": 24, "soul_ofheaven_by_fStikBot": 23, "foodddie": 23, "GervontaDavisByWe1zxn_by_fStikBot": 23, "kissbandcatman_by_fStikBot": 23, "Korean_couple_sticker_by_fStikBot": 23, "Sally_Face3": 23, "Gacha_Face": 23, "cute_insects": 22, "catmemeo_0_by_fStikBot": 22, "uastickersrikakawai_by_fStikBot": 22, "kimimenherachanua": 22, "taehyungsport_by_fStikBot": 22, "JoeYabukiTomorrow_by_fStikBot": 22, "wothalloween": 22, "tanki_s_adskim_ktom_by_fStikBot": 22, "livelycouplemycute_stickers": 22, "Anime027_by_fStikBot": 22, "SwumProgDelft_by_fStikBot": 22, "Sally_Face": 22, "MyMusicStickers": 21, "tmeukrainepease_by_fStikBot": 21, "pizzatowermemes": 21, "Pizzacoookieee_by_fStikBot": 21, "aibobi_by_fStikBot": 21, "GymBroMaster_by_fStikBot": 21, "jsjdjjjff_by_fStikBot": 21, "Hasbulla07": 21, "RomanticGirlPack": 21, "snejanaonopkacrvl_by_fStikBot": 21, "modedepeche": 21, "depechefckngmode": 21, "funnydogggges": 20, "OldmemebyGattaStrafatta_by_fStikBot": 20, "KawaiiEmojixkysluv_by_TgEmodziBot": 20, "Doorsart": 20, "test2228": 20, "Squidgamehello": 20, "t_me_HDDgdyd_by_fStikBot": 20, "flower23_by_fStikBot": 20, "VseBudeUkraine": 20, "Womenwithpaperukr_by_fStikBot": 20, "simplyformula1_by_fStikBot": 20, "Yamane": 20, "Fergarefjf": 20, "HUIWONorvinparadise": 20, "cuteexplosions_by_fStikBot": 19, "splatoon_3": 19, "UPA_UkrainianInsurgentArmy_by_fStikBot": 19, "Food_63_by_fStikBot": 19, "Pizza_head_r_by_fStikBot": 19, "Futbol2862": 19, "ghiblifootball_by_fStikBot": 19, "Dance_63_by_fStikBot": 19, "HeartEmojixkysluv_by_TgEmodziBot": 19, "UhlanAmendGhee_by_fStikBot": 19, "AniMariis": 19, "face_6_by_fStikBot": 19, "Music_music_and_music": 18, "kachalka637": 18, "JoeYabukiCrabCross_by_fStikBot": 18, "romkahrs_by_fStikBot": 18, "pk_2220391_by_Ctikerubot": 18, "byhujanLH": 18, "CatGhoul": 18, "Love_camera_man_by_fStikBot": 18, "Intro_Video_by_Bollywood_Heroine": 18, "Face_is_love": 18, "KawaiiEmoji2xkysluv_by_TgEmodziBot": 17, "kamamoon": 17, "Artaesthetics_by_fStikBot": 17, "GoTacts": 17, "HipSatisHulks_by_fStikBot": 17, "Ftbmm": 17, "TomorrowsJoeee_by_fStikBot": 17, "keanureevesjust_by_fStikBot": 17, "bangtanbro_by_fStikBot": 17, "Https_lovelysoldier11_by_fStikBot": 17, "MangsTittySabra_by_fStikBot": 17, "lovebyaisit_by_fstikbot": 17, "RomanticCouple_farsisticker": 17, "Coupleinlovemmm": 17, "Prushka_moya_donya_by_fStikBot": 17, "Yduduhdd_by_fStikBot": 17, "rubihoshinoari_by_fStikBot": 17, "Mallu_Funny": 16, "TravisScottSticks": 16, "Gdkv_by_fStikBot": 16, "Koffee112": 16, "GhostCallOfDutylol_by_fStikBot": 16, "FORTNITEDANCEPARTY17_by_fStikBot": 16, "RomanticB": 16, "RomanticCoupleInLove": 16, "JerseyCouple12": 16, "jerseycouplestick": 16, "FurraFfinityArt": 15, "Doors_art": 15, "Narisujakalmara": 15, "SquidGame069": 15, "UKRAINE0000": 15, "irredentist": 15, "zhyttie_tiezhke_by_fStikBot": 15, "BrightheartCatsWarr_by_fStikBot": 15, "Chef_tasks": 15, "bloxfruitGOD": 15, "CoostKytesCives_by_fStikBot": 15, "sabrinauqsef_by_fStikBot": 15, "mililom_by_fStikBot": 15, "Dance_34_by_fStikBot": 15, "zkziziksksoAhsoka": 15, "Fortniteweapons5_by_fStikBot": 15, "AnimestikAnime": 15, "Jjkmaanga_by_fStikBot": 15, "Kakugan": 15, "NightmareModeSans": 15, "TeluguHeroes": 14, "oddstocks_by_fStikBot": 14, "foolcardgame": 14, "birthdaybyjenna_by_fStikBot": 14, "DANCEdanceDANCEE": 14, "PLAYDDKISSM": 14, "kissuwu": 14, "userpack19627_by_romashkin1bot": 13, "foxreactions": 13, "khudju_es_by_demybot": 13, "ScissorCity_by_fStikBot": 13, "StickerByfuckedrr_1": 13, "UkrnStickers_by_fStikBot": 13, "ExoExoEcho_by_fStikBot": 13, "Cpreq_by_fStikBot": 13, "EdaFoodTmekanalGhawts": 13, "Derkzo_by_fStikBot": 13, "separatorsBts_by_fStikBot": 13, "umimanga_by_fStikBot": 13, "ben_lovr_by_fStikBot": 13, "Kawaiibykara": 12, "SwordArtOnline_by_stickersthiefbot": 12, "onemorecitylsp_by_fStikBot": 12, "kerix666_by_fStikBot": 12, "Ua18cs16": 12, "Food_60_by_fStikBot": 12, "Birthdayyyyyyyyyyyyyyy": 12, "Revuu421": 12, "BloxFruitTrade2": 12, "furutsubasuketto": 12, "Steroidos_anabolicos_by_fStikBot": 12, "DevonLarratt0": 12, "D_Rhhh": 12, "Soldierhn": 12, "Taaanksss_by_fStikBot": 12, "ILoveYouMadeKaktycYT": 12, "couplepenpen": 12, "Coupleboygirl": 12, "anicutecouple": 12, "narutonarut0naruto_by_fStikBot": 12, "ccuteness_by_fStikBot": 12, "zhigirl_by_fStikBot": 12, "userpack7273403_by_stickrubot": 12, "depressRageFace_by_fStikBot": 12, "Meme3_0": 11, "skzoo_meme_by_fStikBot": 11, "kawa_ii": 11, "Kawaii935": 11, "raccoon_art": 11, "scaremovie": 11, "GlorytoUkraineGlorytoheroes": 11, "t_me_UASyikerMINI_by_fStikBot": 11, "Ukraine890": 11, "Ukrainetoppichik_by_fStikBot": 11, "SplatRepotRamp_by_fStikBot": 11, "mintsmel01_by_fStikBot": 11, "HappyBirthday_video": 11, "JOAQUINBYHEAVENS_by_fStikBot": 11, "RussianGym": 11, "paren_rus": 11, "theheart": 11, "RomanticCoupleInLoveMM": 11, "AnimeOtAllAnimeStickers": 11, "Jane347": 11, "Animgif_by_fStikBot": 11, "DiscoPortraits": 11, "nataliavodianova_by_fStikBot": 11, "Goldsrc_by_fStikBot": 10, "chepyyha": 10, "KindredBBK": 10, "yakozaemae": 10, "sbsjsishw_by_fStikBot": 10, "Adorablepack": 10, "verycuteeecats": 10, "kawaai_rika": 10, "PariyaCore": 10, "dakazu": 10, "Theemojimovie": 10, "Vicecityforever_by_fStikBot": 10, "SextingandtheCity": 10, "calmnesss_by_fStikBot": 10, "natureumamari": 10, "NaruseMio_Keisi_by_fStikBot": 10, "more2014": 10, "Sea_Fairy_Cookies_by_fStikBot": 10, "ukrperemoga": 10, "uaponaduse": 10, "rusynsareukr_by_fStikBot": 10, "UKRZALIZNYTSYA": 10, "livrescene_by_fStikBot": 10, "Coffee_Candy_Cookie": 10, "PizzaTawer": 10, "LemonSticks_by_fStikBot": 10, "corinthianansansan": 10, "FrasesFootball": 10, "Bosinn34": 10, "Bangtan_geniuslab7": 10, "Animelovs": 10, "pk_2737191_by_Ctikerubot": 10, "Jdjdsbsh": 10, "BiblioM_by_fStikBot": 10, "Naruto2_pea4_by_fStikBot": 10, "Aaa_Bibizyana_by_fStikBot": 10, "odowodod_by_fStikBot": 10, "BenesSawnEels_by_fStikBot": 10, "dorian_love_by_fStikBot": 10, "kangsaebyeokr_by_fStikBot": 10, "HelloWumpus": 9, "Cute22255885_by_StickerG_bot": 9, "GameofThrones": 9, "TheLegoBatmanMovieEarth928B": 9, "miracleisinsideyou_by_fStikBot": 9, "PlushDellaBlohaStikers_by_fStikBot": 9, "NiashniStiky_by_fStikBot": 9, "Food_53_by_fStikBot": 9, "FoodButWithALatinTitle": 9, "badthing_by_fStikBot": 9, "pa_f7vOW5TnGhKy7DowWdsN_by_SigStick4Bot": 9, "dancewar": 9, "Animals098": 9, "Bakesbsjek_by_TgEmodziBot": 9, "Couple_zeus": 9, "stickershomesss1_by_stickers_stealer_bot": 9, "Youruduratian4": 9, "huski_by_fStikBot": 9, "BarbarapalvinElia_by_fStikBot": 9, "fuknee": 8, "PinterestMemez_by_fStikBot": 8, "Mlp_meme_sticker": 8, "adorableRvDilL": 8, "Flags3_pea4_by_fStikBot": 8, "porohmem_by_fStikBot": 8, "sXeKyiv": 8, "P3rsona_by_fStikBot": 8, "Ukraineregions": 8, "Eda_Food_D_by_fStikBot": 8, "FoodForThought": 8, "FoodbyTZYK_by_fStikBot": 8, "fiishsby": 8, "F1loverss_by_fStikBot": 8, "danca_loe_5_by_fStikBot": 8, "Military_By_Parsa_Arrow_by_demybot": 8, "SomasPosyFenny_by_fStikBot": 8, "Love2_pea4_by_fStikBot": 8, "Romantic766": 8, "Kiss2": 8, "JerseyCoupleAnimated": 8, "Anime6109": 8, "SniMem": 8, "CuteAnimeMinoru_by_fStikBot": 8, "http_Constance_Dahlia_by_fStikBot": 8, "animeparochka": 8, "bbbeeelllaaa_by_fStikBot": 8, "saudo": 7, "myHonestReactionDrimed_by_fStikBot": 7, "Cute12": 7, "dzhoshlery_tseluyutsya_by_EmojiRu_Bot": 7, "Ukrainian_memes_from_twi": 7, "PTPeppino": 7, "football_players": 7, "Soccer_Pepe": 7, "SmokiBong": 7, "MilitaryPecush": 7, "Miliwojak": 7, "triad_military_legends": 7, "t_me_taekookphilia_by_fStikBot": 7, "bfta_by_fStikBot": 7, "YanXBoris": 7, "Yuukoky_no_Moriarty": 7, "AnimeStikers14": 7, "MemsAnime": 7, "magi_manhva_by_fStikBot": 7, "Mangaaaaaaaaaaaaa": 7, "LuvShewsMoth_by_fStikBot": 7, "b62fe9772bf56c_by_anipackbot": 7, "pack_C154A54E4A794CDF86BD34E9ECCD458A_by_stickeritapp_bot": 6, "m_e_m_e": 6, "spongepopbob_by_fStikBot": 6, "CuteImo": 6, "randommcutiee": 6, "PixelEevees": 6, "ScaryMovieEARTH928B": 6, "MaincastUkraine": 6, "UkraineTeam": 6, "Ukraine_kate_gritsak": 6, "UkrainianStickerPack": 6, "citiesdifferent_by_fStikBot": 6, "Mean_Black_Dormouse_by_fStikBot": 6, "Vkusnaushki": 6, "cadizvideo_by_fStikBot": 6, "Dance491": 6, "Danceff": 6, "Animateddancestix": 6, "Militarypolitics_feels2_by_fStikBot": 6, "Buties_by_fStikBot": 6, "Ffffffsvvdnff_by_fStikBot": 6, "RomanticKiller": 6, "cutecoupleani": 6, "KurokoNoBasukeMangaXkysluv": 6, "naruto8436": 6, "MattNaruto": 6, "HeidsMakarBilly_by_fStikBot": 6, "Https_konakona_by_fStikBot": 6, "YelenaBL": 6, "LizardPals_by_fStikBot": 6, "Https_Ptichki_Trans_Parent_by_fStikBot": 6, "dsrtg": 6, "daphaee": 6, "ilovefunny": 5, "Koooomedy": 5, "TiebaFun": 5, "Memepicsmm_by_fStikBot": 5, "amar_sticker_by_fStikBot": 5, "sticker_556b9890_by_moe_sticker_bot": 5, "Artstikeripon": 5, "ShameArtspack": 5, "AI_Art": 5, "Inclined_Yellow_Bee_by_fStikBot": 5, "ArtSpace_Pack": 5, "BabySquidGame": 5, "Playoak_by_fStikBot": 5, "Movie_quality": 5, "FnafMovie_by_e4zybot": 5, "Aftons_movie": 5, "MaTin_Harris1693801440781_by_toWebmBot": 5, "Traviiistkm": 5, "soft_heart_club_by_fStikBot": 5, "http_naturesaesthetic_by_fStikBot": 5, "kogarasiypy_by_fStikBot": 5, "NAAAAAAAAAUR": 5, "Morskii_svit_by_fStikBot": 5, "stopwarodessa": 5, "StopWar_InUkraine": 5, "UkrainaSiogodni": 5, "UkrainaTeftel": 5, "Ficsator_Ukraine": 5, "Ukraine_by_krasnoselhanin": 5, "pk_2097016_by_Ctikerubot": 5, "Eda_7272_by_fStikBot": 5, "birthdayblam": 5, "BirthdayBoyBlam2": 5, "blackforestwedding_cake": 5, "oGdHL_5410140404_by_Stickerkanger_bot": 5, "WONYOUNGSIM_000_by_fStikBot": 5, "Footballwrld": 5, "Chiggfoot": 5, "Footballersmeme": 5, "teebamh_by_fStikBot": 5, "Dance_13_by_fStikBot": 5, "sharkt": 5, "Turtle7_by_fStikBot": 5, "TankiSIgorem_by_fStikBot": 5, "PFtop_by_fStikBot": 5, "Dragonpanzon": 5, "vazon6": 5, "VagonSpida": 5, "AGGAGAHAHPESPEEPEPEPE_by_fStikBot": 5, "weekendkiss": 5, "a899721479_by_SaitamaRobot": 5, "sifaling": 5, "Anime_devocki": 5, "mangabufffff_by_fStikBot": 5, "Manag689": 5, "XmangaX": 5, "Chmmanga_by_fStikBot": 5, "nyashkiiiiiayreliaa_by_fStikBot": 5, "kabayaaaa_by_fStikBot": 5, "Kobayakawa_by_fStikBot": 5, "Vaan_pis_by_fStikBot": 5, "AnnaGraem7_by_fStikBot": 5, "Anime_Small_Girl": 5, "cursedrealism": 5, "FotoSPopugaemLo3xx": 5, "Reliableswarms_by_fStikBot": 5, "FaseS1_by_fStikBot": 5, "sticker4face": 5, "McAvoyFace": 5, "NetuzbMemes": 5, "Animefaces_Pack": 5, "naruuuustik": 5, "Jinghoyenlog_by_fStikBot": 5, "FunnySb_by_fStikBot": 4, "Ril_meme_by_fStikBot": 4, "MemeEmojixkysluv_by_TgEmodziBot": 4, "skzmeme23_by_fStikBot": 4, "Reactionsl": 4, "ShinghongShai": 4, "MLPMovieAnimated": 4, "StrongUkraine": 4, "stikikiki_by_fStikBot": 4, "Foodandcookies": 4, "SoccerSpatiul": 4, "Dance_53_by_fStikBot": 4, "yfdf1_by_CalsiBot": 4, "t_me_HangerXAvi_by_fStikBot": 4, "MilWarrior": 4, "b62d705b444cab_by_anipackbot": 4, "Romantic_Couples_By_cocopry": 4, "KRCC_by_fStikBot": 4, "Beautyandbeast": 4, "stickers_4638_by_fStikBot": 4, "boqrgjo": 4, "COUPLESANIME": 4, "cutieecoupleee": 4, "lovelycouplestickers": 4, "Naruto9137": 4, "jjapansssmmm_by_fStikBot": 4, "hoi4leaders": 4, "facesforbarbz": 4, "toniboni": 3, "Fun2sh": 3, "meme_meme_meme_6c03_by_fStikBot": 3, "quellidiGatta_by_fStikBot": 3, "sabameme": 3, "PokeReaction": 3, "lihkg_pig_ani_px": 3, "Travis_Bickle": 3, "Madre_Tierra_5D_Flores_2_by_fStikBot": 3, "na_vi": 3, "aquaticAnimals": 3, "SeaKingdom": 3, "Saitamapacks": 3, "Prugody": 3, "Glorytotheheroes": 3, "uapatriotstickers": 3, "DatedVatuAtoll_by_fStikBot": 3, "napasss_by_fStikBot": 3, "UkrainskSHCHtposti9": 3, "Ukraineangrywords": 3, "Yemekfood": 3, "Coffeepepe": 3, "Football_2890595_by_DayStikBot": 3, "Gym_freak": 3, "junkyus": 3, "tanhfhrwed_by_e4zybot": 3, "SketDance": 3, "DancingLetters": 3, "Military_cats_Lobaev_Arms": 3, "AQMV1KU_by_sticker4012Bot": 3, "LetMeLoveYouBae_ItxHoney_by_fStikBot": 3, "RomanticCoupleMM": 3, "GhostHoney": 3, "CoupleStickers82": 3, "Anime1345": 3, "Naruto_pea4_by_fStikBot": 3, "NARUTO985": 3, "mitsurwqq_by_fStikBot": 3, "Fromlos_by_fStikBot": 3, "Lolololowe_by_fStikBot": 3, "tiktokmemephoto_by_fStikBot": 3, "KaMinTsinStiker_by_fStikBot": 3, "Pskdkdkd": 3, "sophistiqu_by_fStikBot": 3, "t_me_punyamondayin_by_fStikBot": 3, "ZeXoR": 3, "HajHajHaj6": 2, "Nofunnyfunny": 2, "Funnypeoplesticker": 2, "Asrofi92": 2, "Funnyoker": 2, "Togetherall": 2, "WideZelda": 2, "xomeme_by_fStikBot": 2, "Memestickerbyamora_by_fStikBot": 2, "F1Reaction2023_by_fStikBot": 2, "Jssvudecis_by_fStikBot": 2, "Kawaii19": 2, "Littlecutiechan": 2, "Nyu_kawai": 2, "JudoArt": 2, "themusick": 2, "musicnewsusguys_by_fStikBot": 2, "muzik0nlife0ff_by_fStikBot": 2, "NewGamePack": 2, "sonicmovie2020SHZ": 2, "TheLegoBatmanMovie_video": 2, "Flags1_pea4_by_fStikBot": 2, "Flags2_pea4_by_fStikBot": 2, "travkabosh_by_fStikBot": 2, "vibeofsaratov": 2, "Just_life_a151_by_fStikBot": 2, "http_Aesthetic_quotes_by_fStikBot": 2, "t_me_xochy_na_more_com_more_otpyck_love_by_fStikBot": 2, "httpsea_and_ocean_and_me_by_fStikBot": 2, "mbbycehonni_by_TgEmodziBot": 2, "Ukraine_and_UPA_by_fStikBot": 2, "UkrainianGreat": 2, "Ukraine_KosiGazon": 2, "UKRAINE_by_XK": 2, "FCDK1927": 2, "KAKZHEAHUENNOBYDMITRIYTKIN": 2, "ukrpalyanicya": 2, "Strebersteamfrommrchromakey_by_fStikBot": 2, "FernFood": 2, "Foodporn": 2, "FOOD2376": 2, "Kofe62": 2, "coffeetime_stickers": 2, "pizza_pizza_by_fStikBot": 2, "pizzagamepizzaguy_by_fStikBot": 2, "PIZZAITALYDIGE44": 2, "Happybirthday55_by_fStikBot": 2, "happy_birthday_sticker": 2, "SportGuy": 2, "UND161_by_fStikBot": 2, "FathiFootball": 2, "ru_football": 2, "fb2014": 2, "Futbol_2014": 2, "Yeah_buddy_by_fStikBot": 2, "LiftingContent_by_fStikBot": 2, "SGR9xmNXoV_by_Stikerhi_bot": 2, "spv_da4bfea0bf90fcd6fd22a864469fe3a3_by_stckrRobot": 2, "BoongTapi": 2, "spv_0a361b11168d2afd528deca17a0c6bd0_by_stckrRobot": 2, "Dance_masti": 2, "coffin_dance_stickers": 2, "DancegirlSPACK": 2, "ManeSixDance": 2, "DanceKrishna": 2, "VCDANCE_by_stickersthiefbot": 2, "dancingchink": 2, "kang_7066980042video_by_Sticker_kang_robot": 2, "mltr_pack": 2, "pk_1959986_by_Ctikerubot": 2, "ArtaPodvoda_by_fStikBot": 2, "ExperiencedBlackRaccoon_by_fStikBot": 2, "btsupremacy_by_fStikBot": 2, "btsgeniuslab7_by_TgEmojiBot": 2, "sigmasoldierboy": 2, "SbJaDw_by_CrieFigBot": 2, "SoldierBoyStickerz": 2, "Soldier_by_AgmaGedDon_by_fStikBot": 2, "jeonsolie": 2, "Sharktankindia": 2, "dajte_tank_moya_semya": 2, "tenekenigstickers_by_fStikBot": 2, "Fortniteweapons_by_fStikBot": 2, "Sylphyeta": 2, "Bagoon_by_fStikBot": 2, "LoveCheren": 2, "Heartslenin": 2, "romanticautumn": 2, "NeethaaneEnPonvasantham_by_fStikBot": 2, "romantic2greatstickers": 2, "Maarrgh_o_o": 2, "zoe11ezoe11e": 2, "Cople_life": 2, "pandanyagemoiii": 2, "Punyaadevaa": 2, "muslimcouple": 2, "narumeme": 2, "animeskaaa": 2, "Anime5410": 2, "Animeuh": 2, "narutohelpfrteodora_by_fStikBot": 2, "narutodrocheri": 2, "Naruto2901": 2, "alar_ef_by_fStikBot": 2, "hotarukisssuviii_by_fStikBot": 2, "bunny_y20wzn_by_fStikBot": 2, "Nanaosaks": 2, "b62ffd01ae6212_by_anipackbot": 2, "animeanimgir": 2, "goodpeople": 2, "rouhengkerpro": 2, "andteam": 1, "fuunyy": 1, "Theoffice11": 1, "hilariousmemesv1": 1, "tmeelbidesu_by_fStikBot": 1, "spb80605d4449cd13070af252d8b7fcad0_by_stckrRobot": 1, "iyfiyfy_by_fStikBot": 1, "ReactionXsTick": 1, "reac_pack": 1, "halisaspack5_by_TgEmodziBot": 1, "recmaymay": 1, "ZetsuPackPart1": 1, "Ianxjiho": 1, "YehBoii": 1, "Hdjsiisieuwuwiiwiw_by_demybot": 1, "Feitap": 1, "jaeoddguzt_by_e4zybot": 1, "Suchadorabledolls": 1, "Art_ac6da_by_TgEmodziBot": 1, "myponypixelart": 1, "liptonmusic": 1, "pngshi_mp3_by_fStikBot": 1, "Musicrelatedsticker": 1, "Dance_Music": 1, "SoNGMeme": 1, "Dlyadushitm": 1, "SquidGame2021": 1, "Gamechat1488": 1, "SnootGame": 1, "BMoviee": 1, "angrybirdsmovie2": 1, "SilentVoice": 1, "kirillTr_stiker_by_fStikBot": 1, "Traveltosota_by_fStikBot": 1, "TraderPr0": 1, "Travscott": 1, "PussyAutistic": 1, "HohloliveAutistic": 1, "deanmancity": 1, "mancitystickers": 1, "swagcity_by_fStikBot": 1, "istickercebad50754c549f1b889be3b8975f51a_by_istickeri19_bot": 1, "SATC_1": 1, "Ksksksksksskkw_by_fStikBot": 1, "Madre_Tierra_5D_1bb2_by_fStikBot": 1, "tmejustthetwoofusstickers1_by_fStikBot": 1, "Natsume_Takashi_by_fStikBot": 1, "Narezki_iz_Avatara_priroda": 1, "ClaseaVINKHA": 1, "seabukanbandarpokeb": 1, "seapesatirhandal": 1, "sea88": 1, "http_BeachBall_by_fStikBot": 1, "Adressese_by_fStikBot": 1, "MountainLionNL": 1, "Ukr22": 1, "GlobalLogicUkraine": 1, "Please_Support_Ukraine": 1, "BayernUkraine": 1, "memesukraine": 1, "InfopulseUkraine": 1, "unkraine_best": 1, "DenNezalezhnosti": 1, "OdeskaOblastModesa": 1, "Peopleliving": 1, "wakavbani": 1, "otsosurkis": 1, "funny_spheres_by_fStikBot": 1, "kyiv_stickers": 1, "sharlierayo_by_fStikBot": 1, "UkrainskKoti": 1, "ukrayinskikapibary": 1, "ukraniancats_by_fStikBot": 1, "UkrainianOtters": 1, "Ukrmemsfrompin": 1, "Ukraincke_by_fStikBot": 1, "LivCullo": 1, "Blisfulmomentfood_by_fStikBot": 1, "Grindage": 1, "Food_video": 1, "istickere42a94e657914d52a7be168690e27c4a_by_istickeri19_bot": 1, "cravings": 1, "PlsStopEating": 1, "pngshiCoffee_by_fStikBot": 1, "caffeinenitin_by_fStikBot": 1, "coffestikermakanan": 1, "CoffeTeaBreakfast": 1, "CoffeeAddicts": 1, "WeLoveCoffee": 1, "cocupJPG": 1, "peppinospaghetti": 1, "PTNoise": 1, "rotioreostikermakanan": 1, "berrycakebunny": 1, "HanBithDay": 1, "PrettyMind_Birthday": 1, "Mandarrrin_by_fStikBot": 1, "HumAppleSticksNeuro_by_fStikBot": 1, "Fruits_Names": 1, "Fruits_Basket_AnimesIndustry": 1, "randelll_by_fStikBot": 1, "ScdV6D4vUG_by_Stikerhi_bot": 1, "Fruitsbasketspecialpack": 1, "MLBBTEAM": 1, "http_CharlesBanana_by_fStikBot": 1, "Media_Football": 1, "ArabFootballLogos": 1, "Funnyfootball1chanel": 1, "UkrainianFootball": 1, "ukrfoot": 1, "footbal2014": 1, "SLYHT_BOONG": 1, "beningbeautiful": 1, "Dancarinos": 1, "Coffindance": 1, "observant": 1, "hiphopYG": 1, "DanceC": 1, "h0483_by_CalsiBot": 1, "Daaance": 1, "Pamparachi": 1, "TheLastDance": 1, "dancifhg": 1, "MilitaryProduction": 1, "milthread": 1, "Tiger_action": 1, "Vsyakiydvizh_by_fStikBot": 1, "Wandering_Coffee_Duck_by_fStikBot": 1, "HotChiliMilitari": 1, "Medvedevpolitics_by_fStikBot": 1, "g1vx54ups_1002490393674_by_QuotLyBot": 1, "BTSRMYMEMBERS": 1, "Pragadiigrp": 1, "bangtan7v_by_fStikBot": 1, "Btscutesticks": 1, "Soldiers_tf2_by_fStikBot": 1, "soldier_Svejk": 1, "Cattichan": 1, "kuroganeeeeeee": 1, "T57heavy": 1, "Fortniteweapons3_by_fStikBot": 1, "Wason_Jocker_by_kitty": 1, "pandey12": 1, "AtomicHeart81": 1, "cutepieX_by_fStikBot": 1, "Myloveworld": 1, "Lovetimes01": 1, "RomanticKnight": 1, "RomantikIdentifyV": 1, "Sadrom": 1, "kemal_starlo_by_fStikBot": 1, "Friends_Chatting_Music_Group_08c8_by_fStikBot": 1, "lizzzzer": 1, "Jeremikefanskys": 1, "tmeaddstikersAnime_my_love_by_fStikBot": 1, "couplegirlandboy": 1, "BATTLECOUPLE": 1, "minamnaboo": 1, "MangaRoman": 1, "Mangaualove0_by_fStikBot": 1, "anime35_99": 1, "NarutoStickersSamurai": 1, "its_silence_Naruto_by_TgEmojis_bot": 1, "hikerutonaruto349": 1, "Narooto": 1, "ddangkies": 1, "anicutee": 1, "xduaa": 1, "jirsikei_by_fStikBot": 1, "t_me_myoriginalcharacter_rahana_by_fStikBot": 1, "Titanme_by_fStikBot": 1, "Herapheristick": 1, "Iqooff9": 1, "titancameraMenpack_by_fStikBot": 1, "rossqwl_by_fStikBot": 1, "TeleTalkieMasks_by_teletalkie_bot": 1, "PunyaNENESjodohMINGYUunchh": 1, "majaayega_by_fStikBot": 1, "bargarskiyhlyab": 1, "CBPeople1997": 1, "RyshAh": 1, "bests17": 1, "A_Model_Advisory_stickerhut": 1, "GigiHadidgirls_by_fStikBot": 1, "karlieklosss_by_fStikBot": 1, "Gfhoopoplin_by_fStikBot": 1, "Luisa_era": 1, "Moderator": 1, "premiumpunkemojiii_by_TgEmodziBot": 424, "Aestheticcss_by_TgEmojis_bot": 410, "Durnikishki_by_TgEmodziBot": 231, "PrettyRabbitEmoji": 134, "Metall_Emoji": 111, "fati_by_TgEmodziBot": 107, "ABCVideoEmoji": 68, "status_ca13ded_by_LoveEmojiBot": 68, "BrawlAnimatedEmojis": 68, "owwwuioooo7fh_by_EmojiRu_Bot": 66, "yourtext_by_TgEmodziBot": 61, "stik_0851f_by_TgEmodziBot": 61, "undertaleemojis": 61, "torosgiris0_by_TgEmodziBot": 60, "stik_frutiger_aero_by_TgEmojis_bot": 55, "MinionsPackEmoji": 55, "cursemojid": 55, "RobloxxEmoji": 52, "SkullgirlsEmoji3": 52, "yunooemoji": 51, "DandysWorldToons_by_TgEmodziBot": 49, "dngrsharf_by_TgEmodziBot": 49, "pinkemoj192737_by_fStikBot": 46, "emojilwii": 46, "NikoOneShotEmoji": 44, "InvincibleEmoji": 41, "BerserkEmojiGaga": 40, "ChibiAlastor_by_TgEmodziBot": 39, "bss_emojipack_1": 38, "streaming_emojis": 38, "x2000e_by_CreateEmojiiBot": 38, "aestheticaemojigoblin": 36, "Advokat_Emoji": 35, "emojipremiumstatus": 35, "genshinpictureIV_by_TgEmodziBot": 34, "bss_emojipack_3": 34, "leeknowhelpfrvist_by_TgEmojis_bot": 33, "zxcemojis": 32, "nyyancat_by_TgEmodziBot": 32, "GemsEmoji": 31, "BlueyCapsulesEmoji": 31, "StarkIndustries_by_TgEmodziBot": 30, "senchousemoji": 30, "TokyoGhoulSTIKERS_by_TgEmodziBot": 30, "FluttershyEmoji": 30, "HatsuneMikuEmoji_Pro": 30, "troistroistrois_by_TgEmodziBot": 30, "PhainonHSRcoolemoji_by_fStikBot": 29, "arnyab_by_TgEmodziBot": 29, "emojibrawlstars": 28, "emojiicookierun": 28, "Poke_Emoji": 28, "TV_girl_b2e64_by_TgEmodziBot": 28, "roblox_emojl_synshles": 28, "emoji_menhera_chan": 27, "JapanPremiuss_by_TgEmodziBot": 27, "Haikyu_by_TgEmodziBot": 27, "tojix_by_TgEmodziBot": 26, "Aaa_a79d7_by_TgEmodziBot": 26, "monster_energy_emojis": 26, "MBTI_Emoji": 26, "AOTEmojis": 26, "RobloxdanceEmoji": 26, "Bykvi7EmojiPuc_by_fStikBot": 26, "proflagsemoji": 25, "Estrella_by_TgEmodziBot": 25, "sticks_mazelov_mazelov_by_EmojiRu_Bot": 25, "HydrogenBomb_by_TgEmodziBot": 25, "momongaemoji_by_fStikBot": 24, "wintergirls_by_TgEmodziBot": 24, "YungLeanEmoji": 24, "konemojianime": 24, "emojiportalll": 24, "Varesaa_by_TgEmodziBot": 23, "kokichioumaemoji": 23, "Mae_NITW_Emojis_by_fStikBot": 23, "RM_Players_by_TgEmodziBot": 23, "CenterOfEmoji72045259": 22, "juliet_diary_autumnpack_by_TgEmojiBot": 22, "whitevibee_by_TgEmojiBot": 22, "its_silence_Itachi_Uchiha_by_TgEmojis_bot": 22, "Subspace_emoji_by_TgEmodziBot": 22, "HinataShoeEmoji_by_fStikBot": 21, "MouthwashingEmojixoley_by_TgEmodziBot": 21, "CenterOfEmoji96706349": 21, "Shinchan_Emoji": 21, "youremyrainbeau_by_TgEmodziBot": 20, "h9wweseternalregrets_emodzi": 20, "orwhateva_by_TgEmodziBot": 20, "GorillazAnimatedByManches_by_TgEmodziBot": 20, "fischlemoji": 20, "emojiaestheticura": 20, "MDPlushiesEmoji": 20, "rinkoemoji_by_fStikBot": 20, "mazellovvvEmoji": 20, "HasbeekEmoji": 19, "BleachEmoji": 19, "GTA_Emoji": 19, "adantivrens_by_TgEmojis_bot": 19, "pk_2242690_by_EmojiRuBot": 19, "miamor_monvidaEmoji": 18, "SailorMoonEmojis": 18, "newyearpack_by_TgEmojiBot": 18, "AttorneyEmoji": 18, "BlueLockEmoji": 18, "blackandred_by_TgEmodziBot": 18, "ddlcnatsukiemoji": 18, "rmememoji": 17, "Hamster_Emoji": 17, "BebopEmoji": 17, "EmojiHelloCharlotte": 17, "chaeyulemoji": 17, "phighting_phhh_by_TgEmodziBot": 17, "emj_Kaoruko_by_TgEmodziBot": 17, "Formula1_Emoji": 17, "hetaliaemoji": 17, "RainbowDashemoji": 16, "kripipasta_premium_by_TgEmodziBot": 16, "DeathWolfByEmoji_Statuses": 16, "staticemojipremm": 16, "Emoji_fan50_by_TgEmodziBot": 16, "happynewyearemojipipka": 16, "enaemojipya": 16, "Alice_Emoji": 16, "RobloxFaceEmoji": 16, "slimeranchertg_by_TgEmojiBot": 16, "i_love_by_iEmojicBot": 16, "Samsungemoji14": 15, "tonto_emoji_by_TgEmojiBot": 15, "KamishiroRuiEmoji": 15, "BlueStyle_by_TgEmodziBot": 15, "pak_trankvila_by_TgEmodziBot": 15, "emoji_flag_by_TgEmojis_bot": 15, "yutsi_gif_by_TgEmojis_bot": 15, "samira_96f11_by_TgEmodziBot": 15, "GTASA_Weapon_by_TgEmodziBot": 15, "melodypizda_by_TgEmojiBot": 15, "DwarfRabbit_by_EmojicBot": 15, "CenterOfEmoji51012313": 15, "yaemikoemoji": 15, "schoolbusgraveyardemoji": 15, "CakeEmojiFTS": 15, "pk_1122421_by_EmojiRuBot": 15, "bubbleemoji_by_TgEmojiBot": 15, "glitch1_by_TgEmojiBot": 15, "stoneisland_emoji": 15, "emojiiigwa": 15, "etellemoji": 14, "bluep_by_TgEmojiBot": 14, "t_me_addemoji_orca_by_fStikBot": 14, "halisaspack2_by_TgEmodziBot": 14, "TerrifierEmojiFTS": 14, "Blackkk_by_iEmojicBot": 13, "Slay_253a1_by_TgEmodziBot": 13, "christmas2025_by_TgEmojiBot": 13, "RyomenSukunaprem0emoji2": 13, "NekoparaVol1emoji_by_vktg_memesaboutneko": 13, "rrinairinaabts_by_TgEmodziBot": 13, "TokyoGhoulEmoji": 13, "chiakinanamiemoji": 13, "durak_online_emoji": 12, "FluentEmojiSet1": 12, "JiaoqiuFoxEmoji_by_fStikBot": 12, "greenpackemojipipka": 12, "emojila_e7d9_by_fStikBot": 12, "Words_by_iEmojicBot": 12, "OrangeAestheticEmoji": 12, "kotiki_e7ccd_by_TgEmodziBot": 12, "laylaemojifuruitsurihausu": 12, "squidgametwonumbers_by_TgEmodziBot": 12, "its_silence_rukia_by_TgEmojis_bot": 12, "CSMEmoji": 12, "FiveNightsTDUpgradedTitanCinemaman_by_TgEmodziBot": 12, "bss_default_emoji_pack": 12, "PeachGomaCatEmoji": 12, "aestheticspremm_by_TgEmodziBot": 12, "pinkp_by_TgEmojiBot": 11, "emuotoriemoji": 11, "adaptemoji_by_TgEmodziBot": 11, "NekoparaVol0emoji_by_vktg_memesaboutneko": 11, "OverFireEmoji": 11, "Dottorefan_by_TgEmodziBot": 11, "sti_Bleachh_by_TgEmojis_bot": 11, "pk_1086734_by_EmojiRuBot": 11, "PvZ_1_by_TgEmodziBot": 11, "MandyPinsEmojis": 11, "kymancanonemoji": 11, "JunjiItoIcons_by_TgEmodziBot": 11, "Lunaponyemoji": 11, "emj_smn_by_TgEmodziBot": 11, "Zema_by_TgEmodziBot": 11, "Parkjihoonemoji": 11, "FortniteDance_by_TgEmodziBot": 11, "OkkotsuYutaprem0emoji": 11, "drakeoffffffffffcccc_by_TgEmodziBot": 11, "trolfejs_ab081_by_TgEmodziBot": 11, "pk_1257616_by_EmojiRuBot": 10, "packf4a69af_by_MyTextEmojiBot": 10, "BNEmojipack": 10, "MrCrawlingFilird_by_TgEmodziBot": 10, "stik_dinozavrik_by_TgEmodziBot": 10, "whitefoxemoji": 10, "justtwilight_by_TgEmodziBot": 10, "ny_i_dnipro_emoji": 10, "splatemoji": 10, "drejk_by_EmojiRu_Bot": 10, "darkpremhiqitokoi_by_TgEmodziBot": 10, "FangPinsEmoji": 10, "ot_frantsa_754ca_by_TgEmodziBot": 10, "AngeloPinsEmoji": 10, "CenterOfEmoji57024924": 10, "pompom_emoji1": 10, "oldadodemoji": 10, "blackwhitepack_by_TgEmojiBot": 10, "sti_tisha_zhiznevskij_by_TgEmodziBot": 10, "kussia_emoji": 10, "ArayoEmoji": 10, "MIN0RS_by_TgEmodziBot": 10, "Meat_Minecraft_emoji": 10, "PersikDeadInsideEmojiPack": 10, "RickyDicky_by_TgEmojis_bot": 10, "B3BRIN1_by_TgEmodziBot": 10, "symbolsemojind": 10, "liveemoji": 10, "halloweenpixel_by_TgEmojiBot": 10, "ohohohoh_by_TgEmojiBot": 10, "JanetPinsEmoji": 10, "pClrznkU_by_EmojiCatalogbot": 10, "hotgirllikemissa_by_TgEmodziBot": 10, "joost1lein_by_TgEmodziBot": 10, "sticks_piro_by_TgEmodziBot": 10, "emoji_murderdrones": 10, "colorfulfest_by_EmojiRu_Bot": 10, "extzypsemoji": 9, "flags_emojiiii": 9, "Emoji_BlackCat": 9, "R4L4a3_by_EmojiRuBot": 9, "OzbEmoji": 9, "BrawlStars_by_EmojicBot": 9, "cutepinkvibe_by_TgEmodziBot": 9, "sticks_9c506_by_TgEmodziBot": 8, "KOneEmojiFree": 8, "buginettes_emoji": 8, "fluttershy1_by_TgEmojiBot": 8, "KungFuPanda_by_TgEmodziBot": 8, "BLUELOCKFOGURESXCHIBIpremiumD_by_TgEmodziBot": 8, "http_t_me_addemoji_GB5_f1_by_fStikBot": 8, "Kolovrat_7136b_by_TgEmodziBot": 8, "emojicinnamoroll_by_fStikBot": 8, "mlpprem_by_TgEmojis_bot": 8, "emoji_Phones": 8, "darkwhitestickers_by_TgEmodziBot": 8, "myemojipipka": 8, "Green_FONT_2_Sitaremoji_by_fStikBot": 8, "bluexmwis_by_TgEmodziBot": 8, "spidermanchucha_by_TgEmodziBot": 8, "rinitishi011_by_TgEmodziBot": 8, "MyMelodyEmojiPack": 8, "nagitokomaedaemoji": 7, "DmcsruEmojies": 7, "Tornado_Emoji": 7, "leto_kogda_pogas_svet_1f9b0_by_TgEmodziBot": 7, "premiumbiskwitttt_by_TgEmodziBot": 7, "Zootop_by_TgEmodziBot": 7, "WorldGumballEmojis": 7, "tyankaSSS_by_TgEmodziBot": 7, "sti_ichigo_by_TgEmodziBot": 7, "cfmotyep_by_TgEmodziBot": 7, "memerndom_by_TgEmojis_bot": 7, "OrangeFace_by_TgEmodziBot": 7, "Premiumemojibyme": 7, "birder_by_TgEmodziBot": 7, "faenonanaksa_by_TgEmodziBot": 7, "dsmpemojistatus": 7, "bloodwdr_by_TgEmodziBot": 7, "N_14639_by_TgEmodziBot": 7, "DandysWorldTrinkets_by_TgEmodziBot": 7, "ColumbinaEmoji_by_TgEmojis_bot": 7, "CenterOfEmoji39795715": 7, "Regretevator_Off_Emojis": 7, "Amnyami_by_TgEmodziBot": 7, "AnimalJamEmojixoley_by_TgEmodziBot": 6, "HxHEmoji": 6, "rein1922emojis": 6, "EmojisEmojixoley_by_TgEmodziBot": 6, "CenterOfEmoji474957": 6, "meep_by_TgEmojiBot": 6, "LIDA_87efc_by_TgEmodziBot": 6, "snow_emojis_1": 6, "brawlstarsst_by_TgEmodziBot": 6, "stik_Enoshima_Junko_by_TgEmodziBot": 6, "world_by_TgEmojiBot": 6, "RYOMENSUKUNApremiumD_by_TgEmodziBot": 6, "zzz_emoji": 6, "CuteEmoji_by_e4zybot": 6, "EmojiSber": 6, "violetmini_by_TgEmojiBot": 6, "NanaEmojixoley_by_TgEmodziBot": 6, "Choppiikcutie2_by_TgEmodziBot": 6, "SNnanka_by_TgEmojis_bot": 6, "S2JujutsuKaisenEmoji": 6, "skyrimprestikidari_by_TgEmodziBot": 6, "CenterOfEmoji50149988": 6, "vibesgirl_by_TgEmojiBot": 6, "CenterOfEmoji25421176": 6, "aesthetic1_by_TgEmojiBot": 6, "worryfrogpack_by_TgEmojiBot": 6, "DoxPackPokoritel_by_TgEmodziBot": 6, "BunnyEmojixoleyyy_by_TgEmodziBot": 6, "emj_skriptonit_by_TgEmodziBot": 6, "Epic_face_d8816_by_TgEmodziBot": 6, "FlorkTelemojisMaydroid": 6, "WhiteTigerEmoji": 6, "White_6a0ba_by_TgEmodziBot": 6, "depressiya_34cc4_by_TgEmodziBot": 6, "Mahitojujutsukaisenemoji_by_TgEmodziBot": 6, "facespremss_by_TgEmodziBot": 6, "durakonlineemojis": 6, "SVTRIGHTHERE_by_TgEmojis_bot": 6, "chpt3whentoby_by_EmojiRu_Bot": 6, "aetheremojii": 6, "Happynewyearemoji": 6, "fossilberry_DsPemoji_by_fStikBot": 6, "BlueFaceEmoji": 6, "powerpuff_by_TgEmojiBot": 6, "oruzhie_SSB2_by_TgEmodziBot": 6, "random_by_by_TgEmodziBot": 6, "begemotik_ba31b_by_TgEmodziBot": 6, "Greencardssh_by_TgEmodziBot": 6, "myamyaya_by_TgEmodziBot": 5, "dilimsss0_by_TgEmojis_bot": 5, "supercringeemoji": 5, "gaxyu_by_TgEmodziBot": 5, "DRAGSNAKEEMOJI": 5, "EmojiVmeste": 5, "v_8_episode_by_EmojiRu_Bot": 5, "merzkoemoji": 5, "nyap_by_TgEmojiBot": 5, "Samiii_m18_by_TgEmodziBot": 5, "noskiki0_by_TgEmodziBot": 5, "sti_4f67c_by_TgEmodziBot": 5, "EmojisByAnhelll_by_TgEmodziBot": 5, "Kdlwbw_by_TgEmodziBot": 5, "deepins2016666666_by_TgEmodziBot": 5, "hinahikawa_by_EmojiRu_Bot": 5, "pipina_kasha_by_TgEmodziBot": 5, "iPpokevoke_by_TgEmojis_bot": 5, "teplyiplastilin_by_TgEmodziBot": 5, "boncelboncel_by_TgEmojis_bot": 5, "pk_1346778_by_EmojiRuBot": 5, "sti_samira_by_TgEmodziBot": 5, "girlboss_by_TgEmodziBot": 5, "status_fe96d77_by_LoveEmojiBot": 5, "adadutmneusnwudnen_by_TgEmodziBot": 5, "NokotanTgPremEmodzi": 5, "WillowPinsEmojie": 5, "Bookspink_by_TgEmodziBot": 5, "gothpack_by_TgEmojiBot": 5, "AnniversaryEmojiIDV": 5, "MaxiEmoji": 5, "LgbbtqkEmoji": 5, "weqvxa_by_TgEmodziBot": 5, "syndremoji": 5, "cancel_dlya_otmeny_vved_2b05d_by_TgEmodziBot": 5, "DandysWorldTwisteds_by_TgEmodziBot": 5, "PremiumEmojisSet": 5, "liriorial_blue_by_TgEmojis_bot": 5, "neforyata_by_TgEmojiBot": 5, "misemojiss_by_TgEmojiBot": 5, "temmiestiker321_by_TgEmodziBot": 5, "Blueemojes": 5, "emj_the_hour_of_joy_by_TgEmodziBot": 5, "BlackLotus_by_TgEmodziBot": 5, "Reactions_TPEmoji": 5, "Xmas_Emojis2": 5, "CharliePinsEmoji": 5, "YoshuraEmoji": 5, "alnstemoji_by_moe_sticker_bot": 5, "gestapo_project_emoji_3": 5, "hsremoji": 5, "MinMurderDrones_by_TgEmodziBot": 5, "DKASHIHH_by_EmojiRu_Bot": 5, "MBrawlStars_by_TgEmodziBot": 5, "Decors_by_TgEmodziBot": 5, "abc2382_by_TgEmojiBot": 5, "dead_angels_by_TgEmodziBot": 5, "status_eb2c4d6_by_LoveEmojiBot": 5, "cylonfortnite_by_TgEmojiBot": 5, "Emoji_nomera": 5, "TinyBunnyEmoji": 5, "dinahy13688_by_TgEmojiBot": 5, "ruchka0202020_by_TgEmodziBot": 5, "Adaptiv_emoji_9c41_by_fStikBot": 5, "piggiemoji": 5, "Batmanpack_by_TgEmodziBot": 5, "astromosolova_emoji": 5, "DiscordBadgesEmoji": 5, "outofideas_by_TgEmodziBot": 5, "YarekDilblen_by_TgEmodziBot": 5, "prem_Silly_Luffy_by_TgEmodziBot": 5, "BrianMosser_by_TgEmodziBot": 5, "CharlotteWiltshire_Emoji": 5, "YellowPictures_by_TgEmodziBot": 5, "KurdishEmoji1": 5, "Viber_pack_sharpRRR_Emoji": 5, "abc3478_by_TgEmojiBot": 5, "Tralalero_by_TgEmodziBot": 5, "devilcatEmoji": 5, "ironfistemoji": 5, "Roblox_emojies": 5, "pk_1096152_by_EmojiRuBot": 5, "Posedishodea_by_TgEmodziBot": 5, "Rarityemoji": 5, "KomaruWorld1_by_TgEmodziBot": 5, "emojibangtan": 5, "abc3942_by_TgEmojiBot": 5, "pwgood_sticks_by_TgEmodziBot": 5, "b_t_by_TgEmodziBot": 5, "neuroeatEmoji": 5, "dealersemoji": 5, "Durovvv_by_TgEmodziBot": 5, "Greenemojis_by_rrzbot": 5, "ruikamishiroemoji": 5, "FACES_MEME_100_EMOJI_FaerBear_channel_by_TgEmodziBot": 5, "may_9_by_TgEmojiBot": 5, "tyuleni_ca2cb_by_TgEmodziBot": 5, "emoji_Miku_by_TgEmojis_bot": 5, "ARC021_ID1019_2_by_TgEmodziBot": 5, "tr7538_by_TgEmodziBot": 5, "sticksalishera_by_TgEmodziBot": 5, "we_are_porks_emoji": 5, "sillybleachprem44_by_TgEmojis_bot": 5, "zombykavk_by_TgEmodziBot": 5, "jahysamaemoji": 5, "abc3589_by_TgEmojiBot": 5, "TMNTEmoji": 5, "adaptive_toji_by_TgEmojis_bot": 5, "tokiohotelhellp_by_TgEmodziBot": 5, "stickyjamEmoji": 5, "mosleybritan_by_TgEmodziBot": 5, "joostklein_by_EmojiRu_Bot": 5, "abc9574_by_TgEmojiBot": 5, "catsksksks_by_TgEmodziBot": 5, "DecorationsEmoji_R1N": 5, "gestapo_project_emoji_2": 5, "Toostikanker_by_TgEmodziBot": 5, "floflowEmoji": 5, "BEYAZTOROSLULAR_by_TgEmojis_bot": 5, "yavausxui_by_TgEmodziBot": 5, "tokh_by_TgEmodziBot": 5, "HamSterSoz_by_TgEmodziBot": 5, "AdaptiveGamesEmojiKtr": 5, "chimin_e712a_by_TgEmodziBot": 5, "Miyazaki_scenery_Emoji": 5, "Emojiset141": 5, "HuaLianPair_by_TgEmodziBot": 5, "sillycats_by_TgEmojiBot": 5, "sti_1783f_by_TgEmodziBot": 5, "lali_by_TgEmojiBot": 5, "applicationemojisv2_by_TgEmojis_bot": 5, "Emojiset95": 5, "tvoyakusulia_by_EmojiRu_Bot": 5, "JoeBidenByEmoji_Statuses": 5, "BSDemoji17": 5, "MadokaMagikaEmoji": 5, "vladosemoji_by_fStikBot": 5, "yokotomi_emoji": 5, "sti_cb035_by_TgEmodziBot": 5, "Aiinnyystickks_by_TgEmojis_bot": 5, "nastya_yslygi_by_TgEmodziBot": 5, "abc777_by_TgEmojiBot": 5, "emojipremiumbredf": 4, "missingemojiflags": 4, "soonielovecat_by_TgEmodziBot": 4, "TEAM_EMOJI": 4, "pastelgummyemojikwii": 4, "Flags_by_iEmojicBot": 4, "RandomEmoj2": 4, "Dota2VMEmojiBySnep": 4, "narinder_by_TgEmodziBot": 4, "moshinabozorvodiyemoji": 4, "Cryoffearemoji": 4, "paradeevich_emojicalnz": 4, "KissesPremium_by_TgEmodziBot": 3, "mazhor_1ca26_by_TgEmodziBot": 3, "purplexmwis_by_TgEmodziBot": 3, "minecraftemojii": 3, "DurakOnlineEmojiPack": 3, "CenterOfEmoji595462": 3, "BACHIRApremiumD_by_TgEmodziBot": 3, "http_t_me_addemoji_EO31_f1_by_fStikBot": 3, "Mika_GenshinImpact_by_TgEmodziBot": 3, "whiteglowemoji": 3, "emj_The_boys_by_TgEmojis_bot": 3, "blackemojii": 3, "undertale_emoji": 3, "mzxaev_by_TgEmodziBot": 3, "clspokemonemoji": 3, "Sukunaroymen6_by_TgEmodziBot": 3, "IkkiMoriEmoji": 3, "emojikitchenpinkEmoji": 3, "kuromiemoj": 3, "pk_1078815_by_EmojiRuBot": 3, "BiscuitVanillaEmoji": 3, "clubromantic_by_TgEmojiBot": 3, "GenshinImpactRU_Emoji": 3, "akimenocanon_by_TgEmojis_bot": 3, "v3737ui_by_TgEmodziBot": 3, "catnoiremoji1": 2, "CenterOfEmoji77250972": 2, "M_Ss_emoji_by_fStikBot": 2, "emojipremiumemoji": 2, "Lalush_by_TgEmojis_bot": 2, "jojo_by_TgEmojiBot": 2, "skufaltushka_by_TgEmodziBot": 2, "HinataEmojiTata": 2, "whiteemj_by_TgEmojiBot": 2, "shadowmilk_cookie_by_TgEmodziBot": 2, "hsremojii": 2, "fdemoji_p1": 2, "FlowersEmojiPack": 2, "Odilov13_by_TgEmojis_bot": 2, "antonpetrovemoji": 2, "redemojimeow": 2, "skypeemoji": 2, "Bleachemojii": 2, "CuteKittenEmoji": 2, "ReaperEmoji": 2, "Katshi_Emoji": 2, "My_Melody_Emoji": 2, "Him_4abd7_by_TgEmodziBot": 2, "GBLse_Emojis1": 2, "Stardew_Emoji": 2, "pusheen_icu34_by_TgEmodziBot": 2, "Red2233_by_TgEmodziBot": 2, "sanriobyiluvmur_by_TgEmodziBot": 2, "k1llbio_by_TgEmodziBot": 2, "sjshbsnslsso_by_TgEmodziBot": 2, "LowTension_Emoji": 2, "http_GayEmoji_by_fStikBot": 2, "coupleemojisinchikstik": 2, "ZXCBiscuitEmoji": 2, "SpriestEmoji": 2, "purple_decor_from_by_TgEmodziBot": 2, "stik_poka_khz_by_TgEmodziBot": 2, "NewJeans_GetUp_Emoji": 2, "FuckingEmojiPack": 2, "pink1_by_TgEmojiBot": 2, "LizoccxPrem_by_TgEmodziBot": 2, "ShrekkekEmoji": 2, "YouTubeEmojisXqcL": 2, "prem_avatariya_by_TgEmodziBot": 2, "lumineemoji": 2, "bloodpack_by_TgEmojiBot": 2, "sti_CMH_CMH_by_EmojiRu_Bot": 2, "cosywinter_by_TgEmodziBot": 2, "CenterOfEmoji715083": 2, "ichigomangprem_by_TgEmojis_bot": 2, "hellokittycute_by_TgEmojiBot": 2, "strange_emojji": 2, "Blewachemoji": 2, "Cutiesgifes_by_TgEmojis_bot": 2, "Blody_TextEmojis": 2, "Sonicbymertviy_by_TgEmodziBot": 2, "StrayKidsMemeEmoji1": 2, "tartaliemoji": 2, "emojicreek": 2, "pack2ca82af_by_MyTextEmojiBot": 2, "CenterOfEmoji84229831": 2, "Hi3rdEmoji": 2, "JJKEmojiPack": 2, "ColettePinsEmoji": 2, "hermione_granger_by_TgEmodziBot": 2, "JejepremsEmoji": 2, "Ranaggets_by_EmojiRu_Bot": 1, "KenjiPinsEmoji": 1, "EFTEmojis": 1, "toxic_telegaemoji": 1, "mlemojis": 1, "seventeenst_by_TgEmojis_bot": 1, "KawaiiEmojianimalmixkwii": 1, "SharkCaroEmojixoley_by_TgEmodziBot": 1, "RedPack_69a0c_by_TgEmodziBot": 1, "FoxPuppy2Emoji": 1, "memmempack_by_TgEmojiBot": 1, "deepinsxakepemoji": 1, "dkdurakemoji": 1, "sptdivo_emojies_by_fStikBot": 1, "mdor_ujobak_by_TgEmodziBot": 1, "rabbits_by_TgEmojiBot": 1, "Memes_by_iEmojicBot": 1, "Furballkittennoemojikwii": 1, "Goodstikersl_by_TgEmodziBot": 1, "xarplar_by_TgEmojiBot": 1, "SiameseCatEmojis": 1, "EmojiByDarusha": 1, "Joe_Black_by_TgEmodziBot": 1, "OmNomEmoji": 1, "HalloweenVibeEmoji": 1, "gojopack_by_TgEmojis_bot": 1, "Eududususuid_by_TgEmodziBot": 1, "khl_emoji_pack": 1, "LineNeonEmoji": 1, "ponyala_by_EmojiRu_Bot": 1, "emojigoemo": 1, "windahanomali_by_TgEmojis_bot": 1, "mitaoemoji": 1, "alphabetmadebygirlloverka_by_TgEmodziBot": 1, "WooyounEmoji1": 1, "Emojeks": 1, "CenterOfEmoji78029679": 1, "emojipackwithrioranger": 1, "SoftDevEmoji": 1, "AleatoriosBlackEmojiByManu": 1, "whitevibe1_by_TgEmojiBot": 1, "jpbrands_by_TgEmodziBot": 1, "Neon_Blue_by_EmojicBot": 1, "favmemojis": 1, "sti_dd9ba_by_TgEmodziBot": 1, "SuguruGetoprem0emoji": 1, "Disneypixelxkysluv_by_TgEmodziBot": 1, "TonyYTemoji": 1, "seelekasuminx_by_EmojiRu_Bot": 1, "pinknew_emoji": 1, "CenterOfEmoji636900": 1, "OVg_eMoji": 1, "Harshop_by_TgEmojis_bot": 1, "MAHITOpremiumD_by_TgEmodziBot": 1, "HelloKittyEmojis": 1, "feliks_helpfrvist_by_TgEmojis_bot": 1, "discoplaids_by_TgEmodziBot": 1, "Heartlett_by_TgEmodziBot": 1, "warmtogetheremoji": 1, "pixelrandom2Emoji": 1, "ArcticFoxFirEmoji": 1, "GameEmojiNGP": 1, "Ronaldogg_by_TgEmodziBot": 1, "Pixel_Emoji": 1, "emoji_zele_by_TgEmodziBot": 1, "goydaemoji_by_TgEmodziBot": 1, "ygnyolongdosa_by_TgEmojis_bot": 1, "CenterOfEmoji80824948": 1, "ChesterPinsEmojis": 1, "windahimut_by_TgEmojis_bot": 1, "CenterOfEmoji425308": 1, "chill_tgpremstikerss_by_TgEmodziBot": 1, "taevxxfemoji": 1, "Adaptive_Em0dzi_SUKA_by_TgEmodziBot": 1, "halisaspack_by_TgEmodziBot": 1, "emj_1fbce_by_TgEmodziBot": 1, "emoji_Boys_by_TgEmodziBot": 1, "CenterOfEmoji686499": 1, "Emoji_8march": 1, "CutTheRopeEmoji": 1, "fatanimalsEmoji": 1, "Programms_emoji": 1, "emoji_fan32_by_TgEmodziBot": 1, "EmojiOneDaa": 1, "emojiyachiruuuuuuu_by_fStikBot": 1, "ChristmasDecorationEmoji": 1, "HELLOKITTY_emojipipka": 1, "ralseideltaruneemoji": 1, "foriymsemoj": 1, "stik_e2382_by_TgEmodziBot": 1, "Oni_Emoji": 1, "CarsModel_by_TgEmodziBot": 1, "KirbyEmojiPack": 1, "Emojiesbyisakov": 1, "crazyemoji_by_TgEmojiBot": 1, "sticks_Pasha_Technique_by_TgEmodziBot": 1, "StuPinsEmoji": 1, "Dk13emoji2": 1, "White_Emoji_by_TgEmodziBot": 1, "Princesscelestiaemoji": 1, "JONAHLIEBERTpremiumD_by_TgEmodziBot": 1, "soukokuemojis": 1, "rehankhanemoji": 1, "ridingitwithyou_by_TgEmodziBot": 1, "kgzflag_by_TgEmojis_bot": 1, "coffeeonyourlips_by_TgEmodziBot": 1, "League_Emojis": 1, "mermaidthings_by_TgEmodziBot": 1, "betaoumaemoji": 1, "BendyEmojis": 1, "emoji_asastagraceland": 1, "NewYear15_Emoji": 1, "smeshariki1_by_TgEmojiBot": 1, "CenterOfEmoji664240": 1, "pinkpink_by_TgEmojis_bot": 1, "game_icons_Emoji": 1, "DuoOwlEmoji": 1, "VincentEmoji": 1, "memojimarishkin": 1, "AnimatedCoupleEmoji": 1, "LXH_Emoji": 1, "Kokomi_stiks_by_TgEmodziBot": 1, "shto1488sho1161_by_TgEmodziBot": 1, "popapaoapaapap_by_EmojiRu_Bot": 1, "KusalochkaEmoji": 1, "PonyEmojiByAsphagnum": 1, "mas_illustra_emoji": 1, "biliemoji": 1, "sk_8_by_TgEmodziBot": 1, "rimurutempest228_by_TgEmodziBot": 1, "CenterOfEmoji_4": 1, "ViP_Emojis": 1, "AIZENpremiumD_by_TgEmodziBot": 1, "ClashRoyaleEmojiTop": 1, "disneymariemoji": 1, "JDH_By_JDSTEP_1_by_TgEmodziBot": 1, "kito_emoji": 1, "witchsetemoji": 1, "PastelPinkEmoji_by_TgEmodziBot": 1, "pack_c0e79_by_TgEmodziBot": 1, "Lumity10_by_TgEmodziBot": 1, "chelovechki_1b953_by_TgEmodziBot": 1, "AANBAEmoji": 1, "cursedemojix": 1, "TGmeloholy_by_TgEmodziBot": 1, "CenterOfEmoji39048257": 1, "neuralRedPandaEmoji": 1, "PardoEmoji": 1, "Neon_Emojis": 1, "irumamiuemoji": 1, "WeiboTelemoji": 1, "alastor083_by_TgEmodziBot": 1, "anutaluxe_by_TgEmodziBot": 1, "techbybirdemoji": 1, "neurohorrorEmoji": 1, "tatuemojistick_by_fStikBot": 1, "turniry_pubg_emoji16": 1, "Hutao_by_DueDejaVu_by_TgEmodziBot": 1, "SmallTiebaEmoji": 1, "Lookism_pack_by_TgEmodziBot": 1, "Nyanaynat_by_TgEmodziBot": 1, "nyashniemoji": 1, "luckystar1_by_TgEmojiBot": 1, "dipins_a11f2_by_EmojiRu_Bot": 1, "emojisbyisakovkhusniddin": 1, "HYUNJINemoji": 1, "bleachh_by_TgEmojis_bot": 1, "Kitiiiiemojiiii_by_TgEmodziBot": 1, "TurquoiseEmoji": 1, "business_emojis": 1, "UNO_Emoji": 1, "yumekoxmwis_by_TgEmodziBot": 1, "Odnoklassniki_EmojiPack": 1, "sanrio_cute_by_TgEmojis_bot": 1, "emojipremiumhehe": 1, "DuckEmoji24": 1, "CenterOfEmoji8772915": 1, "Siralos_okegom_emoji": 1, "scaramegacoffeestick_by_TgEmodziBot": 1, "TrollgeEmoji": 1, "emoji_c00d3_by_TgEmojis_bot": 1, "cutepixel_by_TgEmojiBot": 1, "Eggplantsemoji": 1, "CoastalBounty_by_TgEmodziBot": 1, "pridemoji": 1, "push1st1k_by_TgEmodziBot": 1, "ogbuda_emojicalnz": 1, "bloominthewildernessflowermaidensemoji": 1, "aestetgreenstikidari_by_TgEmodziBot": 1, "BlitzTimesEmoji": 1, "Citymacia_Emoji": 1, "Dolleyegame_by_TgEmodziBot": 1, "emojipackwithkusanaginene": 1, "sticks_asa_mitaka_by_TgEmodziBot": 1, "CenterOfEmoji41129": 1, "cutedecor_by_TgEmojiBot": 1, "Roseemojii": 1, "ZiziEmojis": 1, "WeltYangHSR_thw_by_TgEmodziBot": 1, "CenterOfEmoji33855353": 1, "GlitchEmoji": 1, "thousandautumnsemoji": 1, "brainmaps_by_TgEmodziBot": 1, "IronManEmoji": 1, "CenterOfEmoji93782990": 1, "stik_mofusandcats_by_TgEmodziBot": 1, "foigtemoji": 1, "fightclub_emojicalnz": 1, "N0thingEmoji": 1, "TonTakemoji": 1, "qwweljemoji": 1, "tikt0kemojis": 1, "DividerEmojis": 1, "KaitoSekaiEmoji": 1, "jk_aki_by_TgEmodziBot": 1, "cherryvampire_by_TgEmojiBot": 1, "PixelsEmojiTOOOP": 1, "Falldarkacad_by_TgEmodziBot": 1, "aoimiyakeemoji": 1, "bachelor_26_ua": 99999, "vector_aviacontroI": 9000, "Blyskavka": 8000, "DeepStateUAemoji": 8000};
function publicPack(p, device) {
  const rating = core.ratingOf(db.ratings, p.id);
  const mine = device ? db.ratings.find(r => r.packId === p.id && r.device === device) : null;
  return { ...p, pop: POPULARITY[p.shortName] || p.clicks || 0, rating, myRating: mine ? mine.stars : null, own: !!device && p.ownerDevice === device };
}
// simple per-IP rate limit for writes
const hits = new Map();
function rateLimited(req) {
  const ip = req.socket.remoteAddress || '?';
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 60;
}

// ---------- Telegram ----------
async function tg(method, params) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
  });
  const j = await r.json().catch(() => null);
  if (!j || !j.ok) throw new Error('telegram_' + ((j && j.description) || r.status));
  return j.result;
}
async function downloadTgFile(fileId, baseName) {
  const f = await tg('getFile', { file_id: fileId });
  const ext = path.extname(f.file_path || '') || '.webp';
  const name = baseName + ext;
  const dest = path.join(MEDIA_DIR, name);
  if (!fs.existsSync(dest)) {
    const r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${f.file_path}`);
    if (!r.ok) throw new Error('telegram_download_' + r.status);
    fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  }
  return '/media/' + name;
}
async function fetchPackFromTelegram(parsed) {
  const set = await tg('getStickerSet', { name: parsed.shortName });
  const isEmoji = set.sticker_type === 'custom_emoji';
  if ((parsed.type === 'emoji') !== isEmoji) {
    const e = new Error('type_mismatch'); e.code = 'type_mismatch'; throw e;
  }
  const safe = parsed.shortName.replace(/[^A-Za-z0-9_-]/g, '_');
  // Examples: first stickers that render as a static image. Animated/video
  // stickers need Telegram's static thumbnail; without one they are skipped.
  const examples = [];
  for (const st of set.stickers) {
    if (examples.length >= 3) break;
    let srcId = null;
    if (st.is_animated || st.is_video) {
      if (st.thumbnail && st.thumbnail.file_id) srcId = st.thumbnail.file_id;
      else continue;
    } else srcId = st.file_id;
    const file = await downloadTgFile(srcId, `${safe}-${examples.length + 1}`);
    if (/\.(tgs|webm)$/i.test(file)) continue;
    examples.push({ file, emoji: st.emoji || '' });
  }
  let logo = null;
  if (set.thumbnail && set.thumbnail.file_id) {
    const f = await downloadTgFile(set.thumbnail.file_id, safe + '-logo');
    if (!/\.(tgs|webm)$/i.test(f)) logo = f;
  }
  if (!logo && examples.length) logo = examples[0].file;
  const animated = set.stickers.some(st => st.is_animated || st.is_video);
  return { title: set.title, count: set.stickers.length, logo, examples, animated };
}

// ---------- auto titles / translation / search tags ----------
function cleanPackTitle(name) {
  return String(name || '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*[@➜].*$/, '').replace(/\s+by\s+\S+.*$/i, '')
    .replace(/[^A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9' -]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function titleFromShortName(shortName, theme) {
  const stop = new Set(['by','bot','xana','xanaa','moji','emoji','emodzi','tg','ua','pack','stickers','sticker']);
  const words = String(shortName || '').replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9]+/)
    .filter(w => w.length > 2 && !stop.has(w.toLowerCase()));
  if (words.length) return words.slice(0, 3).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  const themes = { anime:'Аніме', military:'Військові', ukrainian:'Українські', communication:'Спілкування',
    hobby:'Хоббі', travel:'Подорожі', food:'Їжа', sport:'Спорт', love:'Любов', realistic:'Реалістичні' };
  return themes[theme] || 'Стікери';
}
const translateCache = new Map();
async function translateText(text, from, to) {
  const q = cleanPackTitle(text);
  if (!q || from === to) return q;
  const key = from + '>' + to + ':' + q.toLowerCase();
  if (translateCache.has(key)) return translateCache.get(key);
  for (let attempt = 0; attempt < 3; attempt++) try {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from
      + '&tl=' + to + '&dt=t&q=' + encodeURIComponent(q);
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const j = await r.json().catch(() => null);
    let out = j && Array.isArray(j[0]) ? j[0].map(x => x && x[0]).filter(Boolean).join('') : null;
    if (!out) out = q;
    out = cleanPackTitle(out);
    translateCache.set(key, out);
    return out;
  } catch (e) { await new Promise(r => setTimeout(r, 700 * (attempt + 1))); }
  try {
    const r = await fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q)
      + '&langpair=' + from + '|' + to, { signal: AbortSignal.timeout(12000) });
    const j = await r.json().catch(() => null);
    const out = j && j.responseData && j.responseData.translatedText;
    if (out && !/MYMEMORY WARNING|INVALID/i.test(out)) return cleanPackTitle(out);
  } catch (e) {}
  return q;
}
function detectLang(text) {
  return /[а-яёіїєґ]/i.test(text) ? 'uk' : 'en';
}
const LANGUAGE_OVERRIDES = {
  DeepStateUAemoji:'none', IconsInTg:'none', MilitaryDeepStateUA:'none', wfcspins:'none',
  UKRZALZNICYAByKrikri56:'uk', Blyskavka:'uk', ukraina_novosti:'none', kikoriki_2d:'none',
  Blyskavka_8march:'uk', TextAnimated:'en',
};
Object.assign(LANGUAGE_OVERRIDES, {"the_creepy_cat_2_by_UAStickerbot": "en", "StinkyLove": "en", "WackyLetters": "en", "tiny_bunny_vk": "ru", "abc1204_by_TgEmojiBot": "uk", "adaptive4_by_TgEmojiBot": "ru", "autumn4_by_TgEmojiBot": "en", "blackangelic_by_TgEmojiBot": "en", "cats_by_EmojiStikBot": "en", "girlvibe_by_TgEmojiBot": "en", "loveosd_by_TgEmojiBot": "ru", "luxlux_by_TgEmojiBot": "en", "mmmpack_by_TgEmojiBot": "en", "phrases2_by_TgEmojiBot": "ru", "AlphabetFonts": "en", "LettersandNumbersEmoji": "en", "NeonTxT": "en", "NeonTxT2": "en", "TxtEmoji": "en", "iTxtEmoji": "en", "KeyBoardsEmoji": "en"});
const TITLE_OVERRIDES = Object.assign({"bachelor_26_ua": ["Холостяк 2026", "Bachelor 2026"], "kockrlandflagsrandom": ["Довільнии прапор краіни Кук", "Cook country flag random"], "vector_aviacontroI": ["Вектор", "Vector"], "kekockpack": ["Kekockpack", "Kekockpack"], "kekockpack2": ["Kekockpack2", "Kekockpack2"], "kekockpack3": ["Kekockpack3", "Kekockpack3"], "kockrlandflagsformulaone": ["Формули прапора Kockrland", "Kockrland flag formulae"], "kockrlandemojipack": ["Kockrlandemojipack", "Kockrlandemojipack"], "kockrlandemojipack2": ["Kockrlandemojipack2", "Kockrlandemojipack2"], "kockrlandemojipack3": ["Kockrlandemojipack3", "Kockrlandemojipack3"], "kockrlandemojipack4": ["Kockrlandemojipack4", "Kockrlandemojipack4"], "kockrlandemojipack5": ["Kockrlandemojipack5", "Kockrlandemojipack5"], "kockrlandemojipack6": ["Kockrlandemojipack6", "Kockrlandemojipack6"], "kockrlandemojipack7": ["Kockrlandemojipack7", "Kockrlandemojipack7"], "kockrlandhalloweenemojipack": ["Kockrlandhalloweenemojipack", "Kockrlandhalloweenemojipack"], "kockrlandhalloweenemojipack2": ["Kockrlandhalloweenemojipack2", "Kockrlandhalloweenemojipack2"], "kockrlandchristmasemojipack": ["Kockrland christmasemojipack", "Kockrlandchristmasemojipack"], "kockrlandchristmasemojipack2": ["Kockrlandchristmasemojipack2", "Kockrlandchristmasemojipack2"], "kockrlandflagsemojipack": ["Набір смаилів під прапором Kockrland", "Kockrland flag emoji pack"], "kockrlandrandomemojipack": ["Kockrlandrandomemojipack", "Kockrlandrandomemojipack"], "kockrlandrandomemojipack2": ["Kockrlandrandomemojipack2", "Kockrlandrandomemojipack2"], "kockrlandrandomemojipack3": ["Kockrlandrandomemojipack3", "Kockrlandrandomemojipack3"], "PS_WAR_NEW": ["PS ВІИНА новии", "PS WAR new"], "BezFiltriv": ["Bez Filtriv", "Without Filtriv"], "bairaktar_news_emoji": ["Більше новин Emoji", "More News Emoji"], "UNowEmoji": ["Украіна Сеичас по", "Ukraine Seicas by"], "okokok_ua": ["OK через", "OK by"], "vodka_ua": ["Горілка", "Vodka"], "ukraine35_ua": ["35 років незалежності", "35 years of independence"], "Krikri56_1": ["Емоціі Кирила", "Kirill's emotions"], "Krikri_56_ua_24_by_TgEmodziBot": ["Наибільшии набір", "The largest set"], "ukrain_in_anime": ["Украіна в аніме", "Ukraine in anime"], "kulhaker_salt": ["Кулхакерська Сіль", "Coolhacker Salt"], "Halloween_vibe_by_UAStickerbot": ["Хеллоуін", "Halloween"], "autumn_vibe_xanaaa_by_UAStickerbot": ["осінніи настріи", "autumn vibe"], "black_dust_xana_by_UAStickerbot": ["чорнии пил", "black dust"], "bubbly_girl_emoji_by_UAStickerbot": ["Дівчина Бібблі", "Bybbly girl"], "cake_cat_xana_moji_by_UAStickerbot": ["торт кіт", "cake cat"], "dopamine_cat_moji_by_UAStickerbot": ["дофамін", "dopamine"], "doro_nikke_moji_by_UAStickerbot": ["Доро", "Doro"], "du_ganadi_moji_xana_by_UAStickerbot": ["Ти Ганаді", "You Ganadi"], "emoji_prem_xana_by_UAStickerbot": ["Від Uastickerbot", "By Uastickerbot"], "fluffy_bunny_moji_by_UAStickerbot": ["Пухнастии заичик", "Fluffy Bunny"], "fluffy_star_by_UAStickerbot": ["Пухнаста зірка", "Fluffystar"], "foxy_and_wolf_xana_by_UAStickerbot": ["лисиця і вовк", "foxy and wolf"], "gamer_girl_xana_by_UAStickerbot": ["дівчина-геимер", "gamer girl"], "hamsta_emoji_by_UAStickerbot": ["Хом'як", "Hamster"], "hello_kitty_xana_by_UAStickerbot": ["моя мелодія", "my melody"], "idk_soft_xana_by_UAStickerbot": ["м'якии", "soft"], "kawauso_san_moji_by_UAStickerbot": ["Каваусо-сан", "Kawauso-san"], "kurumi_xmas_moji_by_UAStickerbot": ["курумі-чан", "kurumi-chan"], "mikkiriki_emoji_by_UAStickerbot": ["Міккірікі", "Mikkiriki"], "randdom_xana_by_UAStickerbot": ["Випадковии Uastickerbot", "Randdom Uastickerbot"], "sanrio_emojii_by_UAStickerbot": ["Персонаж Санріо", "Sanrio character"], "small_cat_moji_by_UAStickerbot": ["Маленька кішка", "Small cat"], "spring_vibe_xana_by_UAStickerbot": ["весна", "spring"], "strawberry_girl_moji_xana_by_UAStickerbot": ["дівчина", "girl"], "summer_vibe_xana_by_UAStickerbot": ["літня атмосфера", "summer vibe"], "super_humster_by_UAStickerbot": ["Супер хом'як", "Super hamster"], "the_spring_story_by_UAStickerbot": ["Весняна історія", "The Spring Story"], "timid_evil_girlmoji_by_UAStickerbot": ["Боязка дівчина", "Timid girl"], "white_snake_by_UAStickerbot": ["Біла змія", "White snake"], "Kawauso_san_xana_by_UAStickerbot": ["Каваусо-сан", "Kawauso-san"], "Mikkiriki_1_by_UAStickerbot": ["Міккірікі", "Mikkiriki"], "Sailor_Uniform_Girl_by_UAStickerbot": ["Sailor Girl", "Sailor Girl"], "bubbly_girl_xana_by_UAStickerbot": ["Пузирчаста дівчина", "Bubbly girl"], "cake_cat_xana_by_UAStickerbot": ["торт кіт", "cake cat"], "cheeky_hamster_by_UAStickerbot": ["нахабнии хом'як", "cheeky hamster"], "dopamine_cat_xana_by_UAStickerbot": ["дофамін", "dopamine"], "du_ganadi_xanaa_by_UAStickerbot": ["Ти Ганаді", "You Ganadi"], "fluffy_bunny_by_UAStickerbot": ["Пухнастии заичик", "Fluffy Bunny"], "fric_frog_xana_by_UAStickerbot": ["гроші", "money"], "girl_in_hoodie_by_UAStickerbot": ["Дівчина з капюшоном", "Hoodie Girl"], "hamsta_st_by_UAStickerbot": ["Хом'як", "Hamster"], "hamzzi_xana_by_UAStickerbot": ["Хамзі", "Hamzzi"], "kawauso_san_2_by_UAStickerbot": ["Каваусо-сан 2", "Kawauso-san 2"], "kurumi_xmas_xana_by_UAStickerbot": ["курумі-чан різдво", "kurumi-chan xmas"], "momoiro_girl_by_UAStickerbot": ["Момуаро", "Momoiro"], "nikke_dororo_by_UAStickerbot": ["Доро", "Doro"], "silly_alien_xana_by_UAStickerbot": ["заичик-інопланетянин", "alien bunny"], "strawberry_girl_xana_by_UAStickerbot": ["дівчина", "girl"], "t4hell_xana_by_UAStickerbot": ["Юріи Пекло", "Yuri Hell"], "the_creepy_cat_2_by_UAStickerbot": ["Моторошнии кіт 2", "The Creepy Cat2"], "the_creepy_cat_3_by_UAStickerbot": ["Моторошнии кіт 3", "The Creepy Cat3"], "the_creepy_cat_by_UAStickerbot": ["Моторошнии кіт", "The Creepy Cat"], "this_cat_aintright_by_UAStickerbot": ["Цеи кіт не правии", "This cat ain't right"], "timid_girl_devil_by_UAStickerbot": ["Боязка дівчина", "Timid girl"], "AhaNihilux_by_UAStickerbot": ["Ага Ніхілюкс", "Aha Nihilux"], "AlbedoMH_by_UAStickerbot": ["Альбедо", "Albedo"], "Alyosha_by_UAStickerbot": ["Альоша", "Alyosha"], "AventurineMH_by_UAStickerbot": ["Авантюрин", "Aventurine"], "Beidou_by_UAStickerbot": ["Беидоу", "Beidou"], "Bennett_by_UAStickerbot": ["Беннет", "Bennett"], "CarlosOliveira_by_UAStickerbot": ["Карлос Олівеира", "Carlos Oliveira"], "Chevreuse_by_UAStickerbot": ["Chevreuse", "Chevreuse"], "Chongyun_by_UAStickerbot": ["Chongyun", "Chongyun"], "Cissia_by_UAStickerbot": ["Цисія", "Cissia"], "CitlaliMH_by_UAStickerbot": ["Цитлалі", "Citlali"], "DahliaMH_by_UAStickerbot": ["Жоржина", "Dahlia"], "DanHengPermansorTerrae_by_UAStickerbot": ["Dan Heng Permansor Terrae", "Dan Heng Permansor Terrae"], "Danica_by_UAStickerbot": ["Даніка", "Danica"], "DanteMH_by_UAStickerbot": ["Данте", "Dante"], "DeathInTheAfternoon_by_UAStickerbot": ["Смерть у другіи половині дня", "Death in the Afternoon"], "DilucMH_by_UAStickerbot": ["Diluc", "Diluc"], "Escoffier_by_UAStickerbot": ["Ескоф'є", "Escoffier"], "Eula_by_UAStickerbot": ["Еула", "Eula"], "EvanesciaMH_by_UAStickerbot": ["Еванесія", "Evanescia"], "EvelynChevalier_by_UAStickerbot": ["Евелін Шевальє", "Evelyn Chevalier"], "FaruzanMH_by_UAStickerbot": ["Фарузан", "Faruzan"], "FaustYiSang_by_UAStickerbot": ["Фауст і І Санг", "Faust and Yi Sang"], "FocalorsMH_by_UAStickerbot": ["Фокалори", "Focalors"], "FurinaMH_by_UAStickerbot": ["Фурина", "Furina"], "GumiMH_by_UAStickerbot": ["десять", "Ten"], "Highwayman_by_UAStickerbot": ["Розбіиник", "Highwayman"], "HuTaoYanfei_by_UAStickerbot": ["Ху Тао і Яньфеи", "Hu Tao and Yanfei"], "Hysilens_by_UAStickerbot": ["Тиша", "The silence"], "HyunaMH_by_UAStickerbot": ["Хюна", "Hyuna"], "Illuga_by_UAStickerbot": ["Іллуга", "Illuga"], "Jahoda_by_UAStickerbot": ["Полуниця", "Strawberry"], "KaeyaDiluc_by_UAStickerbot": ["Каия і Ділюк", "Kaeya and Diluc"], "KaeyaMH_by_UAStickerbot": ["Каия", "Kaeya"], "KasaneTeto_by_UAStickerbot": ["Касане Тето", "Kasane Teto"], "KeqingMH_by_UAStickerbot": ["Keqing", "Keqing"], "LaSignora_by_UAStickerbot": ["Леді", "The Lady"], "LeiHeng_by_UAStickerbot": ["Леи Хенг", "Lei Heng"], "LeonSKennedymh_by_UAStickerbot": ["Леон Кеннеді", "Leon S Kennedy"], "Linnea_by_UAStickerbot": ["Ліннея", "Linnea"], "LohenMH_by_UAStickerbot": ["Лосось", "Salmon"], "MHRobin_by_UAStickerbot": ["Робін", "Robin"], "Matthias_by_UAStickerbot": ["Матіас", "Matthias"], "Meursault_by_UAStickerbot": ["Мерсо", "Meursault"], "Mitya_by_UAStickerbot": ["Митя", "Mitya"], "MiziMH_by_UAStickerbot": ["Таблиці", "Tables"], "Nero_by_UAStickerbot": ["Нерон", "Nero"], "NicoleReeyn_by_UAStickerbot": ["Ніколь Реи", "Nicole Reey"], "Ningguang_by_UAStickerbot": ["Нінгуан", "Ningguang"], "OdetteMH_by_UAStickerbot": ["Одетта", "Odette"], "PearlMH_by_UAStickerbot": ["Перлина", "Pearl"], "PhoenixReffaella_by_UAStickerbot": ["Фенікс Рефаелла", "Phoenix Reffaella"], "Pramanix_by_UAStickerbot": ["Праманікс", "Pramanix"], "PruneMH_by_UAStickerbot": ["Обрізати", "Prune"], "RemielleDan_by_UAStickerbot": ["Реміель Ден", "Remielle Dan"], "Rerir_by_UAStickerbot": ["Rerir", "Rerir"], "Rien_by_UAStickerbot": ["нічого", "Nothing"], "RonovaMH_by_UAStickerbot": ["Ронова", "Ronova"], "SandroneMH_by_UAStickerbot": ["Сандрон", "Sandrone"], "SparkleMH_by_UAStickerbot": ["Блиск", "Sparkle"], "Sparxie_by_UAStickerbot": ["Спарксі", "Sparxie"], "StelleMH_by_UAStickerbot": ["положення", "position"], "SuaMH_by_UAStickerbot": ["ваш", "Your"], "SuaMizi_by_UAStickerbot": ["Суа і Мізі", "Sua and Mizi"], "TakaraMiyuki_by_UAStickerbot": ["Такара Міюкі", "Takara Miyuki"], "TheDahlia_by_UAStickerbot": ["Жоржина", "The Dahlia"], "Thoma_by_UAStickerbot": ["Тома", "Thoma"], "TohsakaRin_by_UAStickerbot": ["Тосака Рін", "Tohsaka Rin"], "Tsaritsa_by_UAStickerbot": ["Цариця", "Tsaritsa"], "Valeriy_by_UAStickerbot": ["Валеріи", "Valery"], "Varka_by_UAStickerbot": ["Шем", "Sham"], "Vergil_by_UAStickerbot": ["Вергіліи", "Vergil"], "VesnaMH_by_UAStickerbot": ["Весна", "Vesna"], "VodyanitsaMH_by_UAStickerbot": ["Vodyanitsa", "Vodyanitsa"], "VonLycaonMH_by_fStikBot": ["З Лікаону", "From Lycaon"], "Yanfei_by_UAStickerbot": ["Яньфеи", "Yanfei"], "YeShunguang_by_UAStickerbot": ["Є Шуньгуан", "Ye Shunguang"], "YiSang_by_UAStickerbot": ["І Санг", "Yi Sang"], "Yixuan_by_UAStickerbot": ["Ісюань", "Yixuan"], "Zibai_by_UAStickerbot": ["Зібаи", "Zibai"], "AhaNihilux": ["Ага Ніхілюкс", "Aha Nihilux"], "AlbedoMH": ["Альбедо", "Albedo"], "AlyoshaMH": ["Альоша", "Alyosha"], "BeidouMH": ["Беидоу", "Beidou"], "BennettMH": ["Беннет", "Bennett"], "CarlosOliveiraMH": ["Карлос Олівеира", "Carlos Oliveira"], "ChevreuseMH": ["Chevreuse", "Chevreuse"], "ChongyunMH": ["Chongyun", "Chongyun"], "CissiaMH": ["Цисія", "Cissia"], "CitlaliMH2": ["Цитлалі", "Citlali"], "DahliaMH": ["Жоржина", "Dahlia"], "DanHengPermansorTerrae": ["Dan Heng Permansor Terrae", "Dan Heng Permansor Terrae"], "DanicaMH": ["Даніка", "Danica"], "DanteMH": ["Данте", "Dante"], "DeathInTheAfternoon": ["Смерть у другіи половині дня", "Death in the Afternoon"], "EscoffierMH": ["Ескоф'є", "Escoffier"], "EulaMH": ["Еула", "Eula"], "EvanesciaMH": ["Еванесія", "Evanescia"], "EvelynChevalierMH": ["Евелін Шевальє", "Evelyn Chevalier"], "FaruzanMH": ["Фарузан", "Faruzan"], "FocalorsMH": ["Фокалори", "Focalors"], "GumiMH": ["десять", "Ten"], "Highwayman": ["Розбіиник", "Highwayman"], "HuTaoYanfei": ["Ху Тао і Яньфеи", "Hu Tao and Yanfei"], "HysilensMH": ["Тиша", "The silence"], "HyunaMH": ["Хюна", "Hyuna"], "IllugaMH": ["Іллуга", "Illuga"], "JahodaMH": ["Полуниця", "Strawberry"], "KaeyaDilucMH": ["Каия і Ділюк", "Kaeya and Diluc"], "KasaneTetoMH": ["Касане Тето", "Kasane Teto"], "KeqingMH": ["Keqing", "Keqing"], "LaSignoraMH": ["Леді", "The Lady"], "LeiHengMH": ["Леи Хенг", "Lei Heng"], "LeonSKennedyMH": ["Леон Кеннеді", "Leon S Kennedy"], "LinneaMH": ["Ліннея", "Linnea"], "LohenMH": ["Лосось", "Salmon"], "MHAventurine": ["Авантюрин", "Aventurine"], "MHDiluc": ["Diluc", "Diluc"], "MHFurina": ["Фурина", "Furina"], "MHKaeya": ["Каия", "Kaeya"], "MHRobin": ["Робін", "Robin"], "MHSandrone": ["Сандрон", "Sandrone"], "MatthiasMH": ["Матіас", "Matthias"], "MeursaultMH": ["Мерсо", "Meursault"], "MityaMH": ["Митя", "Mitya"], "MiyukiMH": ["Такара Міюкі", "Takara Miyuki"], "MiziMH": ["Таблиці", "Tables"], "NeroMH": ["Нерон", "Nero"], "NicoleMH": ["Ніколь Реи", "Nicole Reey"], "NingguangMH": ["Нінгуан", "Ningguang"], "OdetteMH": ["Одетта", "Odette"], "PearlMH": ["Перлина", "Pearl"], "PhoenixReffaellaMH": ["Фенікс Рефаелла", "Phoenix Reffaella"], "PramanixMH": ["Праманікс", "Pramanix"], "PruneMH": ["Обрізати", "Prune"], "RemielleDanMH": ["Реміель Ден", "Remielle Dan"], "RerirMH": ["Rerir", "Rerir"], "RienMH": ["нічого", "Nothing"], "RonovaMH": ["Ронова", "Ronova"], "SparkleMH": ["Блиск", "Sparkle"], "SparxieMH": ["Спарксі", "Sparxie"], "StelleMH": ["положення", "position"], "SuaMH": ["ваш", "Your"], "SuaMiziMH": ["Суа і Мізі", "Sua and Mizi"], "TheDahliaMH": ["Жоржина", "The Dahlia"], "ThomaMH": ["Тома", "Thoma"], "TohsakaRinMH": ["Тосака Рін", "Tohsaka Rin"], "TsaritsaMH": ["Цариця", "Tsaritsa"], "ValeriyMH": ["Валеріи", "Valery"], "VarkaMH": ["Шем", "Sham"], "VergilMH": ["Вергіліи", "Vergil"], "VesnaMH": ["Весна", "Vesna"], "VodyanitsaMH": ["Vodyanitsa", "Vodyanitsa"], "VonLycaonMH": ["З Лікаону", "From Lycaon"], "YiSangFaust": ["Фауст і І Санг", "Faust and Yi Sang"], "YanfeiMH": ["Яньфеи", "Yanfei"], "YeShunguangMH": ["Є Шуньгуан", "Ye Shunguang"], "YiSangMH": ["І Санг", "Yi Sang"], "YixuanMH": ["Ісюань", "Yixuan"], "ZibaiMH": ["Зібаи", "Zibai"], "Boar90s": ["Кабанчик", "Kabanchik"], "Animanguys": ["Анімангуі", "Animanguys"], "BadCupid": ["Погании Купідон", "Bad Cupid"], "CactusAndBalloon": ["Кактус і повітряна куля", "Cactus And Balloon"], "CheekyHedgehog": ["Іжак", "Hedgehog"], "CartoonFly": ["Літати", "Fly"], "ChineseDragon": ["Китаиськии дракон", "Chinese Dragon"], "CookieAndMilky": ["Печиво і Мілкі", "Cookie and Milky"], "CloudiaSheep": ["Хмара", "Cloudia"], "CowboyBebop": ["Ковбои Бібоп", "Cowboy Bebop"], "Cowboy": ["Ковбои", "Cowboy"], "Crocosaurus": ["Кубігатор", "Cubigator"], "CursedEmojis": ["Прокляті емодзі", "Cursed Emojis"], "CutieMadeline": ["Милашка Медлін", "Cutie Madeline"], "CyberGirl": ["Кібер дівчина", "Cyber Girl"], "DeathNote": ["записка смерті", "Death Note"], "Eggdog": ["Яєчна собака", "Eggdog"], "FatKing": ["Король", "King"], "FroggoInLove": ["Froggo In Love", "Froggo In Love"], "FinnTheBoy": ["Фінн", "Finn"], "FlamyCat": ["Вогнянии кіт", "Flamy Cat"], "FunkyGoose": ["Funky Goose", "Funky Goose"], "HeartyHearts": ["Сердечні серця", "Hearty Hearts"], "Godzi": ["години", "Hours"], "HeavensLamby": ["Ламбі", "Lamby"], "HotCherry": ["Гаряча вишня", "Hot Cherry"], "HotHotHot": ["ХХХ", "XXX"], "HuskySiberian": ["Сибірськии хаскі", "Siberian Husky"], "HumanBox": ["Людська коробка", "Human Box"], "JayAndNana": ["Історія кохання", "Love Story"], "JinxPowder": ["Джинкс", "Jinx"], "KangarooFighter": ["Outback Джек", "Outback Jack"], "LightningBug": ["Бутон блискавки", "Lightning Bud"], "LoveHamsters": ["Люблю хом'яків", "Love Hamsters"], "LovelyPeachy": ["Життя - це персик", "Life s a Peach"], "LiveFlowers": ["Живі Квіти", "Live Flowers"], "MATRESHKA": ["MATRЕSHKA", "MATRESHKA"], "Marshmallow": ["Зефір", "Marshmallow"], "MagicMandrake": ["Чарівна мандрагора", "Magic Mandrake"], "Minecraft": ["Minecraft", "Minecraft"], "Minions": ["Міньиони", "Minions"], "MrMandarine": ["Мандарин", "Mandarin"], "MrPepe": ["Містер Пепе", "Mr Pepe"], "NaughtyMonkey": ["Мавпа", "Monkey"], "MrSandman": ["Пісочна людина", "Sandman"], "PeopleMemes": ["Меми людеи", "People Memes"], "NonromanticBear": ["Неромантичнии ведмідь", "Nonromantic bear"], "PigeonGulya": ["Гуля", "Gulya"], "Potato": ["Картопля", "Potato"], "RickMortyVid_by_MoiStikiBot": ["Рік і Морті", "Rick And Morty"], "SneakerChuck": ["Кросівки Чак", "Sneaker Chuck"], "SteampunkJulia": ["Гарна Юлія", "Steamy Julia"], "SnappyCrab": ["Хапаи цього Краба", "Grab this Crab"], "SportEquip": ["Спортивне спорядження", "Sport Equip"], "StinkyLove": ["Смердюча любов", "Stinky Love"], "StoneGolem": ["Кам'янии Голем", "Stone Golem"], "SweetCarrot": ["Солодка морква", "Sweet Carrot"], "TheEarth": ["Земля", "The Earth"], "Tapir": ["Тапір", "Tapir"], "TheMascot": ["Телеграма", "Telegram"], "TomToodles": ["Том і Тудлз", "Tom and Toodles"], "Utya3D": ["Він ість", "He eats"], "UtyaD": ["Він ість", "He eats"], "WackyLetters": ["Безглузді листи", "Wacky Letters"], "VaultBoy": ["Vault Boy", "Vault Boy"], "ViAndCaitlyn": ["Ві Кеитлін", "Vi Caitlyn"], "VitaminParty": ["Вітамінна вечірка", "Vitamin Party"], "WillByers5SFrLittleDemogorgons_by_fStikBot": ["Will s5 fr", "Will s5 fr"], "YokoChan": ["Иоко", "Yoko"], "abc1204_by_TgEmojiBot": ["Abc1204", "Abc1204"], "sticks_Snow_Vibe_by_TgEmodziBot": ["Снігова атмосфера", "Snow Vibe"], "tiny_bunny_vk": ["Заичик", "Zaichik"], "adaptive1_by_TgEmojiBot": ["адаптивнии", "adaptive"], "adaptive1pack_by_TgEmojiBot": ["адаптивнии", "adaptive"], "adaptive2_by_TgEmojiBot": ["адаптивнии", "adaptive"], "adaptive4_by_TgEmojiBot": ["адаптивнии", "adaptive"], "adaptive3_by_TgEmojiBot": ["адаптивнии", "adaptive"], "adaptive5_by_TgEmojiBot": ["адаптивнии", "adaptive"], "adaptive_by_EmojiStikBot": ["адаптивнии", "adaptive"], "allure_by_TgEmojiBot": ["привабливість", "allure"], "angelspack_by_TgEmojiBot": ["ангел", "angel"], "autumn2_by_TgEmojiBot": ["осінніи настріи", "autumn vibe"], "aught_by_TgEmojiBot": ["нічого", "aught"], "asiancult_by_TgEmojiBot": ["азіатськии", "asian"], "autumn1_by_TgEmojiBot": ["осінь", "autumn"], "autumn3_by_TgEmojiBot": ["осінь", "autumn"], "autumn4_by_TgEmojiBot": ["осінь", "autumn"], "bimbopack_by_TgEmojiBot": ["бімбо", "bimbo"], "bimbo1_by_TgEmojiBot": ["бімбо", "bimbo"], "blackangelic_by_TgEmojiBot": ["ангельськии", "angelic"], "autumnst_by_TgEmojiBot": ["осіння вул", "autumn st"], "autumnvibes_by_TgEmojiBot": ["осінь", "autumn"], "blackfaces_by_TgEmojiBot": ["чорне обличчя", "black face"], "carlogos1_by_TgEmojiBot": ["логотипи автомобілів", "car logos"], "bluesmiley_by_TgEmojiBot": ["синє обличчя", "blue face"], "bwpack1_by_TgEmojiBot": ["Bwpack1", "Bwpack1"], "bwbw1_by_TgEmojiBot": ["Bwbw1", "Bwbw1"], "cars2_by_TgEmojiBot": ["автомобілі", "cars"], "bspins_by_TgEmojiBot": ["bs шпильки", "bs pins"], "catbasil_by_TgEmojiBot": ["котячии базилік", "cat basil"], "cats_dogs_by_TgEmojiBot": ["коти собаки", "cats dogs"], "cats6_by_TgEmojiBot": ["коти", "cats"], "cats_by_EmojiStikBot": ["коти", "cats"], "catsmeow_by_TgEmojiBot": ["коти", "cats"], "catspic_by_TgEmojiBot": ["коти", "cats"], "christmas2_by_TgEmojiBot": ["різдво", "christmas"], "clashroyalepin_by_TgEmojiBot": ["clash royale", "clash royale"], "colored1_by_TgEmojiBot": ["кольоровии", "colored"], "colored_by_TgEmojiBot": ["кольоровии", "colored"], "colors1_by_TgEmojiBot": ["кольори", "colors"], "coolpack_by_TgEmojiBot": ["круто", "cool"], "coralinepack_by_TgEmojiBot": ["коралін", "coraline"], "cutecatspack_by_TgEmojiBot": ["милі котики", "cute cats"], "dark8_by_TgEmojiBot": ["темнии", "dark"], "dark1_by_TgEmojiBot": ["темнии", "dark"], "dark_by_EmojiStikBot": ["темнии", "dark"], "corpsebride1_by_TgEmojiBot": ["труп нареченоі", "corpse bride"], "darkgrace_by_TgEmojiBot": ["темна благодать", "dark grace"], "doggies1_by_TgEmojiBot": ["собачки", "doggies"], "darwinw_by_TgEmojiBot": ["дарвін", "darwin"], "doodlepack_by_TgEmojiBot": ["doodle", "doodle"], "drawingpack_by_TgEmojiBot": ["малюнок", "drawing"], "eddiem_by_TgEmojiBot": ["Едді М", "Eddie M"], "emojiki1_by_TgEmojiBot": ["emoji", "emoji"], "elevenst_by_TgEmojiBot": ["Одинадцять", "Eleven"], "finnw_by_TgEmojiBot": ["Фін В", "Finn W"], "finnw1_by_TgEmojiBot": ["Фін В", "Finn W"], "fleur_by_TgEmojiBot": ["флер", "fleur"], "frutigeraero1_by_TgEmojiBot": ["фруктовии аеро", "fruity aero"], "flexpack_by_TgEmojiBot": ["flex", "flex"], "funkost_by_TgEmojiBot": ["funko вул", "funko st"], "garbagecan_by_TgEmojiBot": ["сміття", "garbage"], "girlpack1_by_TgEmojiBot": ["дівчина", "girl"], "gently_by_TgEmojiBot": ["обережно", "gently"], "glory1_by_TgEmojiBot": ["слава", "glory"], "girlvibe_by_TgEmojiBot": ["атмосфера", "vibe"], "gray2_by_TgEmojiBot": ["сірии", "gray"], "grayemoji_by_TgEmojiBot": ["сірии", "gray"], "graypack_by_TgEmojiBot": ["сірии", "gray"], "grayvibe_by_TgEmojiBot": ["сірии", "gray"], "gumballw_by_TgEmojiBot": ["жвавии м'яч", "gumball"], "greenface_by_TgEmojiBot": ["зелене обличчя", "green face"], "halloween1_by_TgEmojiBot": ["хелловін", "halloween"], "halloween2_by_TgEmojiBot": ["хелловін", "halloween"], "hamstertt_by_TgEmojiBot": ["хом'як", "hamster"], "happybirthdaypack_by_TgEmojiBot": ["з днем народження", "happy birthday"], "heavenly_by_TgEmojiBot": ["небеснии", "heavenly"], "hawaii_by_TgEmojiBot": ["Гаваі", "hawaii"], "hibiscusflower_by_TgEmojiBot": ["гібіскус", "hibiscus"], "japanvibe1_by_TgEmojiBot": ["японська атмосфера", "japan vibe"], "japanvibe2_by_TgEmojiBot": ["японська атмосфера", "japan vibe"], "loveosd_by_TgEmojiBot": ["love осд", "love osd"], "luxewinter_by_TgEmojiBot": ["люкс зима", "luxe winter"], "luxlux_by_TgEmojiBot": ["люкс", "lux"], "maxm_by_TgEmojiBot": ["Макс М", "Max M"], "medicalpack_by_TgEmojiBot": ["медичнии", "medical"], "mem1_by_TgEmojiBot": ["мем", "mem"], "meme1pack_by_TgEmojiBot": ["мем", "meme"], "memetop_by_TgEmojiBot": ["мем", "meme"], "mikew_by_TgEmojiBot": ["Маик В", "Mike W"], "milliebbb_by_TgEmojiBot": ["Міллі BBB", "Millie BBB"], "milliebbb1_by_TgEmojiBot": ["Міллі BBB", "Millie BBB"], "mlp1_by_TgEmojiBot": ["mlp", "mlp"], "mmmpack_by_TgEmojiBot": ["ммм", "mmm"], "nancyw_by_TgEmojiBot": ["Ненсі В", "Nancy W"], "mytalkingangela_by_TgEmojiBot": ["Mytalkingangela", "Mytalkingangela"], "moonpack1_by_TgEmojiBot": ["місяць", "moon"], "nativewinter_by_TgEmojiBot": ["рідна зима", "native winter"], "newyear2027_by_TgEmojiBot": ["новии рік", "new year"], "nightlife_by_TgEmojiBot": ["нічне життя", "nightlife"], "noahs_by_TgEmojiBot": ["Ноа С", "Noah S"], "noahs1_by_TgEmojiBot": ["Ноа С", "Noah S"], "noir_by_TgEmojiBot": ["нуар", "noir"], "nyaash_by_TgEmojiBot": ["іі", "her"], "nyakss_by_TgEmojiBot": ["іі", "her"], "okpack_by_TgEmojiBot": ["Okpack", "Okpack"], "oldtumblr_by_TgEmojiBot": ["старии tumblr", "old tumblr"], "orangeface_by_TgEmojiBot": ["помаранчеве обличчя", "orange face"], "omgpack_by_TgEmojiBot": ["Боже", "omg"], "packk1_by_TgEmojiBot": ["упаковка", "pack"], "photott_by_TgEmojiBot": ["фотки з тт", "photos from TT"], "phrases2_by_TgEmojiBot": ["фрази", "phrases"], "pinkface_by_TgEmojiBot": ["рожеве обличчя", "pink face"], "pocoyoyo_by_TgEmojiBot": ["pocoyo", "pocoyo"], "pray_by_TgEmojiBot": ["молитися", "pray"], "purplecolr_by_TgEmojiBot": ["фіолетовии", "purple"], "purplewhite_by_TgEmojiBot": ["фіолетовии", "purple"], "purpleface_by_TgEmojiBot": ["фіолетове обличчя", "purple face"], "pusheen1_by_TgEmojiBot": ["pusheen", "pusheen"], "random1chek_by_TgEmojiBot": ["випадковии", "random"], "rageface1_by_TgEmojiBot": ["люте обличчя", "rage face"], "random5_by_TgEmojiBot": ["випадковии", "random"], "random4_by_TgEmojiBot": ["випадковии", "random"], "redface_by_TgEmojiBot": ["червоне обличчя", "red face"], "redred1_by_TgEmojiBot": ["червонии", "red"], "robinb_by_TgEmojiBot": ["Робін Б", "Robin B"], "sadies_by_TgEmojiBot": ["Сеиді С", "Sadie S"], "sculptura_by_TgEmojiBot": ["скульптура", "sculpture"], "sentimental1_by_TgEmojiBot": ["сентиментальнии", "sentimental"], "seavibe1_by_TgEmojiBot": ["морська атмосфера", "sea vibe"], "set1_by_TgEmojiBot": ["встановити", "set"], "shep1_by_TgEmojiBot": ["вона", "she"], "shepack_by_TgEmojiBot": ["вона", "she"], "sheshe1_by_TgEmojiBot": ["вона", "she"], "sheshe_by_TgEmojiBot": ["вона", "she"], "slay4ka_by_TgEmojiBot": ["вбити", "slay"], "slayok_by_TgEmojiBot": ["вбити", "slay"], "softcute_by_TgEmojiBot": ["м'якии", "soft"], "snoopy1_by_TgEmojiBot": ["підглядає", "snoopy"], "softik_by_TgEmojiBot": ["м'якии", "soft"], "softsweet_by_TgEmojiBot": ["м'якии", "soft"], "something1_by_TgEmojiBot": ["щось", "something"], "space_by_EmojiStikBot": ["простір", "space"], "spottylove_by_TgEmojiBot": ["плямисте кохання", "spotty love"], "spring2_by_TgEmojiBot": ["піксельна пружина", "pixel spring"], "stfunko1_by_TgEmojiBot": ["funko вул", "funko st"], "steveh_by_TgEmojiBot": ["Стів Х", "Steve H"], "starspack_by_TgEmojiBot": ["зірки", "stars"], "stfunko_by_TgEmojiBot": ["funko вул", "funko st"], "stpair_by_TgEmojiBot": ["пара вул", "pair st"], "strange1_by_TgEmojiBot": ["дивно", "strange"], "strange_by_TgEmojiBot": ["дивно", "strange"], "strange2_by_TgEmojiBot": ["дивно", "strange"], "strangerthings1_by_TgEmojiBot": ["незнаиомі речі", "stranger things"], "strangerthings2_by_TgEmojiBot": ["незнаиомі речі", "stranger things"], "strangerthings3_by_TgEmojiBot": ["незнаиомі речі", "stranger things"], "tropical_by_TgEmojiBot": ["тропічнии", "tropical"], "ttpic_by_EmojiStikBot": ["tt рис", "tt pic"], "tealface_by_TgEmojiBot": ["блакитне обличчя", "teal face"], "twilightvibe2_by_TgEmojiBot": ["сутінки", "twilight"], "tumblr2k16_by_TgEmojiBot": ["Tumblr2k16", "Tumblr2k16"], "twilightvibe3_by_TgEmojiBot": ["сутінки", "twilight"], "twilightvibe_by_TgEmojiBot": ["сутінки", "twilight"], "valentinesday3_by_TgEmojiBot": ["день Святого Валентина", "valentine's day"], "valentinesday_by_EmojiStikBot": ["день Святого Валентина", "valentine s day"], "vlove_by_TgEmojiBot": ["vloves", "vloves"], "vintage_by_EmojiStikBot": ["старовиннии", "vintage"], "village1_by_TgEmojiBot": ["село", "village"], "vogue1_by_TgEmojiBot": ["мода", "vogue"], "voguepack_by_TgEmojiBot": ["мода", "vogue"], "whathm_by_TgEmojiBot": ["що", "what"], "whiteface_by_TgEmojiBot": ["біле обличчя", "white face"], "whatok_by_TgEmojiBot": ["що", "what"], "winter2_by_TgEmojiBot": ["зима", "winter"], "wintervibe1_by_TgEmojiBot": ["зима", "winter"], "yellowface_by_TgEmojiBot": ["жовте обличчя", "yellow face"], "IconsInTg": ["Старі ікони", "Old Icons"], "wfcspins": ["прапори", "flags"], "DeepStateUAemoji": ["DeepStateUA", "DeepStateUA"], "MilitaryDeepStateUA": ["Віиськові для DeepStateUA", "Military for DeepStateUA"], "UKRZALZNICYAByKrikri56": ["УКРЗАЛІЗНИЦЯ", "UKRAZILZNYTSYA"], "Blyskavka": ["Блискавка", "Lightning"], "kikoriki_2d": ["Смішарики", "Smeshariki"], "ukraina_novosti": ["Украіна 24 7", "Ukraine 24 7"], "Blyskavka_8march": ["8 Березня", "March 8"], "TextAnimated": ["Анімовании текст", "Animated Text"], "AlphabetFonts": ["Алфавіт", "Alphabet"], "ArrowsPublic": ["Громадські Стрілки", "Public Arrows"], "BearEmoji": ["Ведмідь Emoji", "Bear Emoji"], "AutoEmoji": ["МАРКА АВТО", "CAR BRAND"], "CheckAnimated": ["Перевірте Анімовании", "Check Animated"], "CheckIcons": ["Перевірте значки", "Check icons"], "CryptoIconsEmoji": ["Крипто іконки", "Crypto Icons"], "CrownIcon": ["CrownIcon", "CrownIcon"], "DotsIcons": ["крапки іконки", "Dots Icons"], "FoodIcon": ["Харчування іконки", "Food Icons"], "EroticIcon": ["Еротичні іконки", "Erotic Icons"], "DrinkIcons": ["Напіи ікон", "Drink Icons"], "FruitsEmojis": ["Фрукти Emoji", "Fruits Emoji"], "FunnyPublicPack": ["Громадськии пакет", "Public Pack"], "GeekIcons": ["GeekIcons", "GeekIcons"], "GiftBoxEmoji": ["Подарункова коробка ікон", "Gift Box Icons"], "HeartsEm": ["Анімовані серця", "Hearts Animated"], "IconsBlueEmoji": ["Пакет значків", "Icons Pack"], "IconsPack2": ["Пакет значків 2", "Icons Pack 2"], "IconsPack3": ["Пакет значків 3", "Icons Pack 3"], "IconsPublicPack": ["Великии пакет іконок", "Icons Big Pack"], "KeyBoardsEmoji": ["Клавіатура", "KeyBoard"], "LettersandNumbersEmoji": ["Букви і цифри", "Letters and Numbers"], "Lineage2Emoji": ["Lineage2", "Lineage2"], "NeonTxT": ["NeonTxT 1", "NeonTxT 1"], "Lineage2Skills": ["Навички Lineage2", "Lineage2 Skills"], "NeonTxT2": ["NeonTxT 2", "NeonTxT 2"], "Random2025_emoji": ["Випадковии 2025", "Random 2025"], "PiratesEmoji": ["Пірат", "Pirate"], "RoadSignEmojis": ["дорожні знаки", "Road Signs"], "Socialpackicons": ["Соціальні іконки", "Social Icons"], "StarEmojii": ["Зірка Emoji", "Star Emoji"], "StarIcons": ["Зіркові іконки", "Star Icons"], "SymbolPackEmoji": ["Пакет символів", "Symbol Pack"], "TxtEmoji": ["текст", "Text"], "VibesMood": ["Vibes Настріи", "Vibes Mood"], "Un1cornEmoji": ["Єдиноріг Emoji", "Unicorn Emoji"], "WarsEmoji": ["Віина", "War"], "alarmemoji": ["сигналізація", "Alarm"], "XmasNewYear": ["Різдво", "Xmas"], "iHalloween": ["Пакет Хеллоуін", "Halloween Pack"], "kurayamiemoji": ["кураямі", "kurayami"], "iTxtEmoji": ["Текстовии пакет", "Text Pack"], "uiuxemoji": ["Пакет значків", "Icons Pack"], "iconspublic": ["Значки 1", "Icons 1"], "oceanemoji": ["O C E A N", "O C E A N"], "Hoarse_Horse_NFT_by_EmojiRu_Bot": ["Хрипкии кінь NFT", "Hoarse Horse NFT"], "ari_vk": ["Арі з", "Ari from"], "birdbrain_moe": ["І знову Ворон Морон", "And again Raven Moron"], "caprian_vk": ["Капріян", "Kaprian"], "bunniks_vk": ["Кролики", "Rabbits"], "flowers_max": ["Квіти", "Flowers"], "froglet_vk": ["Джабзик", "Jabzik"], "moneyla_vk": ["Маніла від", "Manila from"], "ratrock": ["качалка качалка", "rocker rocker"], "puppersnvk": ["Піськи від", "Peski from"], "re_reiko": ["Р Е Реико", "RE Reiko"], "rudolph_vk": ["Рудольф", "Rudolf"], "sealey_vk": ["Тулеша с", "Tulesha from"], "thario_vk": ["Таріо", "Tario"]}, {"black_dust_xana_by_UAStickerbot": ["Чорний котик", "Black Cat"], "du_ganadi_moji_xana_by_UAStickerbot": ["Білі собачки", "White Dogs"], "du_ganadi_xanaa_by_UAStickerbot": ["Білі собачки", "White Dogs"], "emoji_prem_xana_by_UAStickerbot": ["Квіти й зірки", "Flowers and Stars"], "fluffy_star_by_UAStickerbot": ["Пухнасті котики", "Fluffy Cats"], "mikkiriki_emoji_by_UAStickerbot": ["Білий кролик", "White Rabbit"], "Mikkiriki_1_by_UAStickerbot": ["Білий кролик", "White Rabbit"], "randdom_xana_by_UAStickerbot": ["Маски й серця", "Masks and Hearts"], "the_spring_story_by_UAStickerbot": ["Весняні тваринки", "Spring Animals"], "strawberry_girl_moji_xana_by_UAStickerbot": ["Полунична дівчина", "Strawberry Girl"], "strawberry_girl_xana_by_UAStickerbot": ["Полунична дівчина", "Strawberry Girl"], "t4hell_xana_by_UAStickerbot": ["Фіолетова дівчина", "Purple Girl"], "HotHotHot": ["Гаряче", "Hot"], "MATRESHKA": ["Матрьошка", "Matryoshka"], "Boar90s": ["Кабанчик", "Little Boar"], "Crocosaurus": ["Крокодил", "Crocodile"], "LightningBug": ["Світлячок", "Firefly"], "TheMascot": ["Поні й вовк", "Pony and Wolf"], "abc1204_by_TgEmojiBot": ["Рожева абетка", "Pink Alphabet"], "flowers_max": ["Квіти", "Flowers"], "bunniks_vk": ["Кролики", "Bunnies"], "puppersnvk": ["Песики", "Puppies"], "ratrock": ["Щур рокер", "Rocker Rat"], "birdbrain_moe": ["Ворон Морон", "Voron Moron"]});
async function enrichPackTitles(p) {
  if (LANGUAGE_OVERRIDES[p.shortName]) p.language = LANGUAGE_OVERRIDES[p.shortName];
  else if (/канал/.test(p.desc || '') && p.language === 'uk') p.language = 'none';
  let base = cleanPackTitle(p.formTitle || p.tgTitle || p.title);
  if (base.replace(/[^A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/g, '').length < 3) base = titleFromShortName(p.shortName, p.theme);
  if (!base) return;
  const src = detectLang(base);
  const uk = src === 'uk' ? base : await translateText(base, 'en', 'uk');
  const en = src === 'en' ? base : await translateText(base, 'uk', 'en');
  p.title = uk || base;
  p.titleEn = en || base;
  if (TITLE_OVERRIDES[p.shortName]) { p.title = TITLE_OVERRIDES[p.shortName][0]; p.titleEn = TITLE_OVERRIDES[p.shortName][1]; }
  p.tgTitle = p.tgTitle || base;
  const tagSet = new Set(core.generateTags({
    title: [base, uk, en].join(' '), theme: p.theme, type: p.type,
    language: p.language, desc: p.desc || '',
  }));
  for (const w of [uk, en, base].join(' ').toLowerCase().split(/[^a-zа-яёіїєґ0-9]+/i))
    if (w.length > 2) tagSet.add(w);
  p.tags = [...tagSet].slice(0, 40);
  p.titlesEnriched = 4;
}
async function enrichAllPackTitles() {
  const queue = (db.packs || []).filter(p => p.titlesEnriched !== 4 || (LANGUAGE_OVERRIDES[p.shortName] && p.language !== LANGUAGE_OVERRIDES[p.shortName]));
  console.log('title enrich queue', queue.length);
  let done = 0;
  async function worker() {
    while (queue.length) {
      const p = queue.shift();
      try { await enrichPackTitles(p); } catch (e) { console.error('enrich failed', p.shortName, e.message); }
      if (++done % 25 === 0) { save(); console.log('title enrich progress', done); }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  save();
  console.log('title enrich done', done);
}

// ---------- API ----------
async function api(req, res, url) {
  const device = deviceOf(req);
  const parts = url.pathname.split('/').filter(Boolean); // api, ...

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, telegramConfigured: !!TOKEN, persistent: !!(SUPABASE_URL && SUPABASE_KEY), packs: db.packs.length });
  }
  if (url.pathname.startsWith('/api/admin/')) {
    if (!ADMIN_KEY || req.headers['x-admin-key'] !== ADMIN_KEY)
      return sendJson(res, 403, { error: 'admin_forbidden' });
    if (req.method === 'GET' && url.pathname === '/api/admin/packs') {
      const packs = db.packs.slice()
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .map(p => ({ ...publicPack(p, null), ownerDevice: p.ownerDevice || null }));
      return sendJson(res, 200, { packs, users: Object.keys(db.users || {}).length,
        ratings: (db.ratings || []).length });
    }
    if (req.method === 'DELETE' && parts.length === 4 && parts[1] === 'admin' && parts[2] === 'packs') {
      const i = db.packs.findIndex(x => x.id === decodeURIComponent(parts[3]));
      if (i < 0) return sendJson(res, 404, { error: 'not_found' });
      const removed = db.packs.splice(i, 1)[0];
      db.ratings = (db.ratings || []).filter(r => r.packId !== removed.id);
      save();
      return sendJson(res, 200, { ok: true, removed: removed.id });
    }
    if (req.method === 'POST' && parts.length === 5 && parts[1] === 'admin' && parts[2] === 'packs' && parts[4] === 'rename') {
      const p = db.packs.find(x => x.id === decodeURIComponent(parts[3]));
      if (!p) return sendJson(res, 404, { error: 'not_found' });
      const body = await readBody(req).catch(() => ({}));
      const title = String(body.title || '').trim().slice(0, 70);
      if (!title) return sendJson(res, 422, { error: 'bad_title' });
      p.title = title;
      if (body.author) p.author = String(body.author).trim().slice(0, 40);
      if (body.theme && core.THEMES.some(t => t.id === body.theme)) p.theme = body.theme;
      save();
      return sendJson(res, 200, { ok: true, id: p.id, title: p.title, author: p.author });
    }
    if (req.method === 'POST' && parts.length === 5 && parts[1] === 'admin' && parts[2] === 'packs' && parts[4] === 'pin') {
      const p = db.packs.find(x => x.id === decodeURIComponent(parts[3]));
      if (!p) return sendJson(res, 404, { error: 'not_found' });
      const body = await readBody(req).catch(() => ({}));
      p.pinned = [1, 0, -1].includes(body.pinned) ? body.pinned : 0;
      save();
      return sendJson(res, 200, { ok: true, id: p.id, pinned: p.pinned });
    }
    return sendJson(res, 404, { error: 'not_found' });
  }
  if (req.method === 'GET' && url.pathname === '/api/themes') {
    return sendJson(res, 200, { themes: core.CATALOG_THEMES.map(({id, uk, en}) => ({id, uk, en})) });
  }
  if (req.method === 'GET' && url.pathname === '/api/packs') {
    const lang = url.searchParams.get('lang') || 'uk';
    const theme = url.searchParams.get('theme');
    const q = url.searchParams.get('q') || '';
    let list = lang === 'all' ? db.packs.slice() : db.packs.filter(p => core.langMatches(p, lang));
    if (theme) list = list.filter(p => p.theme === theme);
    let out;
    if (q) {
      out = list.map(p => ({ p, s: core.searchScore(p, q) })).filter(x => x.s > 0)
        .sort((a, b) => (b.p.pinned || 0) - (a.p.pinned || 0) || b.s - a.s || (b.p.clicks || 0) - (a.p.clicks || 0))
        .slice(0, 80).map(x => publicPack(x.p, device));
    } else {
      out = list.map(p => publicPack(p, device)).sort(core.compareBest);
    }
    return sendJson(res, 200, { packs: out });
  }
  if (req.method === 'GET' && parts.length === 3 && parts[1] === 'packs') {
    const p = db.packs.find(x => x.id === decodeURIComponent(parts[2]));
    if (!p) return sendJson(res, 404, { error: 'not_found' });
    return sendJson(res, 200, { pack: publicPack(p, device) });
  }
  if (req.method === 'POST' && url.pathname === '/api/packs') {
    if (rateLimited(req)) return sendJson(res, 429, { error: 'rate_limited' });
    if (!device) return sendJson(res, 400, { error: 'no_device' });
    const body = await readBody(req).catch(e => ({ __err: e.message }));
    if (body.__err) return sendJson(res, 400, { error: body.__err });
    const v = core.validateSubmission(body, db.packs);
    if (!v.ok) return sendJson(res, 422, { error: v.errors[0], errors: v.errors });
    if (!TOKEN) return sendJson(res, 503, { error: 'telegram_not_configured' });
    let fetched;
    try { fetched = await fetchPackFromTelegram(v.parsed); }
    catch (e) {
      if (e.code === 'type_mismatch') return sendJson(res, 422, { error: 'type_mismatch' });
      return sendJson(res, 502, { error: 'telegram_fetch_failed', detail: String(e.message).slice(0, 200) });
    }
    const banned = core.containsBanned(fetched.title);
    if (banned) return sendJson(res, 422, { error: 'banned_content' });
    const user = ensureUser(device);
    // Display name comes from the form; the real Telegram title only feeds
    // search tags. A @nickname inside the Telegram title is shown as the
    // author, while deletion rights stay with whoever placed the pack.
    const formName = String(body.name || '').trim().slice(0, 70);
    const nick = (fetched.title.match(/@[A-Za-z0-9_]{3,32}/) || [])[0];
    const pack = {
      id: v.parsed.shortName, shortName: v.parsed.shortName,
      title: formName || fetched.title, tgTitle: fetched.title, formTitle: formName || '',
      type: v.parsed.type, theme: body.theme, language: body.language,
      author: nick || user.name || 'Користувач', price: 0, url: v.parsed.url,
      desc: String(body.desc || '').trim().slice(0, 160), descEn: String(body.desc || '').trim().slice(0, 160),
      count: fetched.count, logo: fetched.logo, examples: fetched.examples,
      animated: !!fetched.animated,
      tags: core.generateTags({ title: (formName || fetched.title) + ' ' + fetched.title, theme: body.theme, type: v.parsed.type, language: body.language, desc: body.desc }),
      ownerDevice: device, clicks: 0, createdAt: new Date().toISOString(),
    };
    try { await enrichPackTitles(pack); } catch (e) {}
    db.packs.push(pack); save();
    return sendJson(res, 201, { pack: publicPack(pack, device) });
  }
  if (req.method === 'DELETE' && parts.length === 3 && parts[1] === 'packs') {
    const i = db.packs.findIndex(x => x.id === decodeURIComponent(parts[2]));
    if (i < 0) return sendJson(res, 404, { error: 'not_found' });
    if (!device || db.packs[i].ownerDevice !== device) return sendJson(res, 403, { error: 'not_owner' });
    db.packs.splice(i, 1); save();
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && parts.length === 4 && parts[1] === 'packs' && parts[3] === 'tags') {
    if (rateLimited(req)) return sendJson(res, 429, { error: 'rate_limited' });
    const p = db.packs.find(x => x.id === decodeURIComponent(parts[2]));
    if (!p) return sendJson(res, 404, { error: 'not_found' });
    if (!device || p.ownerDevice !== device) return sendJson(res, 403, { error: 'not_owner' });
    const body = await readBody(req).catch(() => ({}));
    const tags = core.validateTags(body.tags);
    if (!tags) return sendJson(res, 422, { error: 'bad_tags' });
    p.tags = tags; save();
    return sendJson(res, 200, { pack: publicPack(p, device) });
  }
  if (req.method === 'POST' && parts.length === 4 && parts[1] === 'packs' && ['rate','open','click'].includes(parts[3])) {
    if (rateLimited(req)) return sendJson(res, 429, { error: 'rate_limited' });
    if (!device) return sendJson(res, 400, { error: 'no_device' });
    const p = db.packs.find(x => x.id === decodeURIComponent(parts[2]));
    if (!p) return sendJson(res, 404, { error: 'not_found' });
    const user = ensureUser(device);
    if (parts[3] === 'rate') {
      const body = await readBody(req).catch(() => ({}));
      const stars = Number(body.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) return sendJson(res, 422, { error: 'bad_stars' });
      if (db.ratings.some(r => r.packId === p.id && r.device === device)) return sendJson(res, 409, { error: 'already_rated' });
      db.ratings.push({ packId: p.id, device, stars, at: new Date().toISOString() });
    } else if (parts[3] === 'open') {
      if (!user.opened.includes(p.id)) user.opened.push(p.id);
      db.opens.push({ packId: p.id, device, at: new Date().toISOString() });
    } else {
      p.clicks = (p.clicks || 0) + 1;
    }
    save();
    return sendJson(res, 200, { pack: publicPack(p, device) });
  }
  if (url.pathname === '/api/me') {
    if (!device) return sendJson(res, 400, { error: 'no_device' });
    const user = ensureUser(device);
    if (req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      if (typeof body.name === 'string' && body.name.trim()) user.name = body.name.trim().slice(0, 40);
      if (['uk','en'].includes(body.lang)) user.lang = body.lang;
      save();
    }
    const own = db.packs.filter(p => p.ownerDevice === device);
    const ownIds = new Set(own.map(p => p.id));
    const received = db.ratings.filter(r => ownIds.has(r.packId));
    const stats = {
      opened: user.opened.length,
      ownPacks: own.length,
      ratingsReceived: received.length,
      fiveStarsReceived: received.filter(r => r.stars === 5).length,
      telegramClicks: own.reduce((a, p) => a + (p.clicks || 0), 0),
    };
    return sendJson(res, 200, {
      user: { name: user.name, lang: user.lang, status: core.accountStatus(own.length) },
      stats, ownPacks: own.map(p => publicPack(p, device)),
    });
  }
  return sendJson(res, 404, { error: 'not_found' });
}

// ---------- static ----------
const mediaRepairInFlight = new Map();
async function ensureMedia(name) {
  const filePath = path.join(MEDIA_DIR, name);
  if (fs.existsSync(filePath) || !TOKEN) return filePath;
  const pack = (db.packs || []).find(p => p.shortName &&
    [p.logo, ...(p.examples || []).map(e => e.file)]
      .some(f => f && path.basename(f) === name));
  if (!pack) return filePath;
  if (!mediaRepairInFlight.has(pack.shortName)) {
    mediaRepairInFlight.set(pack.shortName, (async () => {
      const fresh = await fetchPackFromTelegram(
        { shortName: pack.shortName, type: pack.type === 'emoji' ? 'emoji' : 'stickers' });
      pack.logo = fresh.logo; pack.examples = fresh.examples;
      pack.count = fresh.count; pack.animated = !!fresh.animated;
      save();
    })().catch(e => console.error('media repair failed', pack.shortName, e.message))
      .finally(() => mediaRepairInFlight.delete(pack.shortName)));
  }
  await mediaRepairInFlight.get(pack.shortName);
  return filePath;
}
async function serveStatic(req, res, url) {
  let filePath;
  if (url.pathname.startsWith('/media/')) {
    const name = path.basename(decodeURIComponent(url.pathname));
    filePath = await ensureMedia(name);
  } else {
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    filePath = path.join(PUBLIC_DIR, rel);
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(PUBLIC_DIR, 'index.html');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': url.pathname.startsWith('/media/') || url.pathname.startsWith('/seed/') ? 'public, max-age=86400' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch(e => { console.error(e); sendJson(res, 500, { error: 'server_error' }); });
  } else serveStatic(req, res, url);
});
// Packs added before the thumbnail fix may hold .tgs/.webm previews that a
// browser cannot show; refetch their logo/examples once at startup.
async function repairAnimatedPacks() {
  if (!TOKEN) return;
  const queue = (db.packs || []).filter(p => {
    const missingMedia = [p.logo, ...(p.examples || []).map(e => e.file)]
      .some(f => f && f.startsWith('/media/')
        && !fs.existsSync(path.join(MEDIA_DIR, path.basename(f))));
    const bad = /\.(tgs|webm)$/i.test(p.logo || '')
      || (p.examples || []).some(e => /\.(tgs|webm)$/i.test(e.file || ''))
      || p.animated === undefined || missingMedia;
    return bad && p.shortName;
  });
  console.log('preview repair queue', queue.length);
  let done = 0;
  async function worker() {
    while (queue.length) {
      const p = queue.shift();
      try {
        const fresh = await fetchPackFromTelegram(
          { shortName: p.shortName, type: p.type === 'emoji' ? 'emoji' : 'stickers' });
        p.logo = fresh.logo; p.examples = fresh.examples; p.count = fresh.count;
        p.animated = !!fresh.animated;
        if (++done % 25 === 0) { save(); console.log('preview repair progress', done); }
      } catch (e) { console.error('preview repair failed', p.shortName, e.message); }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  save();
  console.log('preview repair done', done);
}
if (require.main === module) {
  server.listen(PORT, async () => {
    console.log(`STICKERS MARKET: http://localhost:${PORT} (telegram ${TOKEN ? 'configured' : 'NOT configured'})`);
    await remoteLoad();
    remoteReady = true;
    repairAnimatedPacks();
    enrichAllPackTitles();
  });
}
module.exports = { server };
