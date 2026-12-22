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
const TITLE_OVERRIDES = {"black_dust_xana_by_UAStickerbot": ["Чорний котик", "Black Cat"], "du_ganadi_moji_xana_by_UAStickerbot": ["Білі собачки", "White Dogs"], "du_ganadi_xanaa_by_UAStickerbot": ["Білі собачки", "White Dogs"], "emoji_prem_xana_by_UAStickerbot": ["Квіти й зірки", "Flowers and Stars"], "fluffy_star_by_UAStickerbot": ["Пухнасті котики", "Fluffy Cats"], "mikkiriki_emoji_by_UAStickerbot": ["Білий кролик", "White Rabbit"], "Mikkiriki_1_by_UAStickerbot": ["Білий кролик", "White Rabbit"], "randdom_xana_by_UAStickerbot": ["Маски й серця", "Masks and Hearts"], "the_spring_story_by_UAStickerbot": ["Весняні тваринки", "Spring Animals"], "strawberry_girl_moji_xana_by_UAStickerbot": ["Полунична дівчина", "Strawberry Girl"], "strawberry_girl_xana_by_UAStickerbot": ["Полунична дівчина", "Strawberry Girl"], "t4hell_xana_by_UAStickerbot": ["Фіолетова дівчина", "Purple Girl"], "HotHotHot": ["Гаряче", "Hot"], "MATRESHKA": ["Матрьошка", "Matryoshka"], "Boar90s": ["Кабанчик", "Little Boar"], "Crocosaurus": ["Крокодил", "Crocodile"], "LightningBug": ["Світлячок", "Firefly"], "TheMascot": ["Поні й вовк", "Pony and Wolf"], "abc1204_by_TgEmojiBot": ["Рожева абетка", "Pink Alphabet"], "flowers_max": ["Квіти", "Flowers"], "bunniks_vk": ["Кролики", "Bunnies"], "puppersnvk": ["Песики", "Puppies"], "ratrock": ["Щур рокер", "Rocker Rat"], "birdbrain_moe": ["Ворон Морон", "Voron Moron"]};
async function enrichPackTitles(p) {
  if (LANGUAGE_OVERRIDES[p.shortName]) p.language = LANGUAGE_OVERRIDES[p.shortName];
  else if (/канал/.test(p.desc || '') && p.language === 'uk') p.language = 'none';
  let base = cleanPackTitle(p.tgTitle || p.title);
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
  p.titlesEnriched = 3;
}
async function enrichAllPackTitles() {
  const queue = (db.packs || []).filter(p => p.titlesEnriched !== 3 || (LANGUAGE_OVERRIDES[p.shortName] && p.language !== LANGUAGE_OVERRIDES[p.shortName]));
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
    let out = list.map(p => publicPack(p, device));
    if (q) {
      out = out.map(p => ({ p, s: core.searchScore(p, q) })).filter(x => x.s > 0)
        .sort((a, b) => (b.p.pinned || 0) - (a.p.pinned || 0) || b.s - a.s || core.compareBest(a.p, b.p)).map(x => x.p);
    } else {
      out.sort(core.compareBest);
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
      title: formName || fetched.title, tgTitle: fetched.title,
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
