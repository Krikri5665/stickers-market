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
function publicPack(p, device) {
  const rating = core.ratingOf(db.ratings, p.id);
  const mine = device ? db.ratings.find(r => r.packId === p.id && r.device === device) : null;
  return { ...p, rating, myRating: mine ? mine.stars : null, own: !!device && p.ownerDevice === device };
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
