'use strict';
// Pure algorithms: no I/O, unit-tested in tests/core.test.js

const THEMES = [
  { id: 'communication', uk: 'Спілкування', en: 'Communication', synonyms: ['чат','розмова','привіт','chat','talk','hello','communication'] },
  { id: 'hobby', uk: 'Хоббі', en: 'Hobbies', synonyms: ['хобі','захоплення','hobby','hobbies','fun'] },
  { id: 'travel', uk: 'Подорожі', en: 'Travel', synonyms: ['подорож','туризм','відпустка','travel','trip','vacation'] },
  { id: 'ukrainian', uk: 'Українські', en: 'Ukrainian', synonyms: ['україна','український','ukraine','ukrainian','ua'] },
  { id: 'food', uk: 'Їжа', en: 'Food', synonyms: ['їжа','смачно','кухня','food','eat','yummy'] },
  { id: 'sport', uk: 'Спорт', en: 'Sport', synonyms: ['спорт','футбол','тренування','sport','football','gym'] },
  { id: 'military', uk: 'Військові', en: 'Military', synonyms: ['військо','армія','зсу','military','army','war'] },
  { id: 'love', uk: 'Любов', en: 'Love', synonyms: ['любов','кохання','романтика','серце','троянда','love','romance','heart','rose','valentine'] },
  { id: 'anime', uk: 'Аніме', en: 'Anime', synonyms: ['аніме','манга','anime','manga','kawaii'] },
  { id: 'realistic', uk: 'Реалістичні', en: 'Realistic', synonyms: ['реалістичні','фото','realistic','photo','real'] },
  { id: 'none', uk: 'Без теми', en: 'No theme', synonyms: [] },
];
const CATALOG_THEMES = THEMES.filter(t => t.id !== 'none');
const LANGUAGES = ['uk', 'en', 'none'];

// Word-boundary-ish banned check: whole tokens only, so «доставка»
// does not trigger «ставка»-style false positives.
const BANNED = ['casino','казино','ставки','betting','porn','порно','xxx','viagra','віагра','наркотики','drugs','спам','spam','безкоштовні гроші','free money','крипта заробіток'];

function parseTelegramLink(input) {
  if (!input || typeof input !== 'string') return null;
  const text = input.trim();
  // Accept a link inside pasted text, tg:// links and bare short names with prefix.
  const m = text.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(addstickers|addemoji)\/([A-Za-z0-9_]{3,64})/i)
        || text.match(/tg:\/\/(addstickers|addemoji)\?set=([A-Za-z0-9_]{3,64})/i);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  return {
    type: kind === 'addemoji' ? 'emoji' : 'stickers',
    shortName: m[2],
    url: `https://t.me/${kind}/${m[2]}`,
  };
}

const TRANSLIT = {а:'a',б:'b',в:'v',г:'h',ґ:'g',д:'d',е:'e',є:'ye',ж:'zh',з:'z',и:'y',і:'i',ї:'yi',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ь:'',ю:'yu',я:'ya',ы:'y',э:'e',ъ:'',ё:'yo'};
function translit(s) {
  return String(s).toLowerCase().split('').map(c => TRANSLIT[c] !== undefined ? TRANSLIT[c] : c).join('');
}
function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zа-яёіїєґ0-9 ]/gi, ' ').replace(/\s+/g, ' ').trim();
}
function tokens(s) { return normalize(s).split(' ').filter(Boolean); }

function containsBanned(text) {
  const norm = ' ' + normalize(text) + ' ';
  const toks = new Set(tokens(text));
  for (const bad of BANNED) {
    if (bad.includes(' ')) { if (norm.includes(' ' + normalize(bad) + ' ')) return bad; }
    else if (toks.has(normalize(bad))) return bad;
  }
  return null;
}

function generateTags({ title, theme, type, language, desc }) {
  const tags = new Set();
  const add = t => { const n = normalize(t); if (n && n.length > 1) tags.add(n); };
  tokens(title).forEach(w => { add(w); add(translit(w)); });
  tokens(desc || '').filter(w => w.length >= 3).forEach(w => { add(w); add(translit(w)); });
  add(title); add(translit(title));
  const th = THEMES.find(t => t.id === theme);
  if (th) { add(th.uk); add(th.en); th.synonyms.forEach(add); }
  if (type === 'emoji') ['емодзі','emoji','custom emoji','смайли'].forEach(add);
  else ['стікери','stickers','sticker pack','стікерпак'].forEach(add);
  if (language === 'uk') ['українські','ukrainian','ua'].forEach(add);
  if (language === 'en') ['english','англійські','en'].forEach(add);
  return [...tags].slice(0, 40);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1, prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

const hayCache = new WeakMap();
// Score a pack against a query. Exact > prefix > tag > fuzzy.
function searchScore(pack, query) {
  const q = normalize(query);
  if (!q) return 0;
  const qT = translit(q);
  const title = normalize(pack.title);
  const titleT = translit(pack.title);
  let score = 0;
  if (title === q || titleT === qT) score = Math.max(score, 100);
  if (title.startsWith(q) || titleT.startsWith(qT)) score = Math.max(score, 80);
  if (title.includes(q) || titleT.includes(qT)) score = Math.max(score, 60);
  const descN = normalize(pack.desc || '');
  if (descN && (descN === q || descN.includes(q))) score = Math.max(score, 45);
  const th = THEMES.find(t => t.id === pack.theme);
  let hay = hayCache.get(pack);
  if (!hay) { hay = new Set([
    ...tokens(pack.title), ...tokens(translit(pack.title)),
    ...tokens(pack.titleEn || ''), ...tokens(pack.desc || ''),
    ...tokens(translit(pack.desc || '')),
    ...(pack.tags || []).flatMap(t => [normalize(t), translit(t)]),
    normalize(pack.author), translit(pack.author || ''),
    normalize(pack.shortName || ''),
    ...(th ? [normalize(th.uk), normalize(th.en), ...th.synonyms.map(normalize)] : []),
    pack.type === 'emoji' ? 'емодзі' : 'стікери',
    pack.type === 'emoji' ? 'emoji' : 'stickers',
    pack.language === 'uk' ? 'українська' : pack.language === 'en' ? 'english' : 'без тексту',
  ]); hayCache.set(pack, hay); }
  for (const qt of [...tokens(q), ...tokens(qT)]) {
    if (hay.has(qt)) score = Math.max(score, 50);
    else {
      for (const h of hay) {
        if (h.startsWith(qt) && qt.length >= 3) { score = Math.max(score, 35); break; }
        if (qt.length >= 4 && Math.abs(qt.length - h.length) <= 1 && levenshtein(qt, h) <= 1) { score = Math.max(score, 30); break; }
        if (qt.length >= 7 && Math.abs(qt.length - h.length) <= 2 && levenshtein(qt, h) <= 2) { score = Math.max(score, 22); break; }
      }
    }
  }
  return score;
}

function langMatches(pack, uiLang) {
  if (!pack.language || pack.language === 'none') return true;
  return pack.language === uiLang;
}

function ratingOf(ratings, packId) {
  const list = ratings.filter(r => r.packId === packId);
  if (!list.length) return { average: 0, votes: 0, fiveStars: 0 };
  const sum = list.reduce((a, r) => a + r.stars, 0);
  return { average: Math.round((sum / list.length) * 10) / 10, votes: list.length, fiveStars: list.filter(r => r.stars === 5).length };
}

// Best first: more votes, then higher average, then more Telegram clicks.
function compareBest(a, b) {
  if (b.rating.votes !== a.rating.votes) return b.rating.votes - a.rating.votes;
  if (b.rating.average !== a.rating.average) return b.rating.average - a.rating.average;
  // No ratings at all: partially transparent logo background first.
  if (!a.rating.votes && !b.rating.votes && !!b.transparent !== !!a.transparent)
    return (b.transparent ? 1 : 0) - (a.transparent ? 1 : 0);
  return (b.clicks || 0) - (a.clicks || 0);
}

function accountStatus(ownCount) {
  if (ownCount > 5) return 'master';
  if (ownCount >= 1) return 'creator';
  return 'user';
}

function validateSubmission({ url, type, theme, language, agree, name, desc }, existingPacks) {
  const errors = [];
  const parsed = parseTelegramLink(url);
  if (!parsed) errors.push('bad_link');
  else {
    if (type && parsed.type !== type) errors.push('type_mismatch');
    if (existingPacks.some(p => p.shortName.toLowerCase() === parsed.shortName.toLowerCase())) errors.push('duplicate');
  }
  if (!THEMES.some(t => t.id === theme)) errors.push('bad_theme');
  if (!LANGUAGES.includes(language)) errors.push('bad_language');
  if (agree !== true) errors.push('no_agree');
  if (containsBanned(`${name || ''} ${desc || ''}`)) errors.push('banned_content');
  return { ok: errors.length === 0, errors, parsed };
}

// Owner-edited search tags: clean, unique, bounded.
function validateTags(tags) {
  if (!Array.isArray(tags)) return null;
  const seen = new Set(); const out = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().replace(/\s+/g, ' ').slice(0, 30);
    const key = normalize(tag);
    if (tag.length < 2 || !key || seen.has(key) || containsBanned(tag)) continue;
    seen.add(key); out.push(tag);
    if (out.length >= 24) break;
  }
  return out;
}

module.exports = { THEMES, CATALOG_THEMES, LANGUAGES, parseTelegramLink, translit, normalize, tokens, containsBanned, generateTags, levenshtein, searchScore, langMatches, ratingOf, compareBest, accountStatus, validateSubmission, validateTags };
