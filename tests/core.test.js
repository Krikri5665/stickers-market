'use strict';
const test = require('node:test');
const assert = require('node:assert');
const core = require('../lib/core');

test('parseTelegramLink: stickers, emoji, tg://, link in text', () => {
  assert.deepEqual(core.parseTelegramLink('https://t.me/addstickers/bachelor_26_ua'),
    { type: 'stickers', shortName: 'bachelor_26_ua', url: 'https://t.me/addstickers/bachelor_26_ua' });
  assert.equal(core.parseTelegramLink('t.me/addemoji/hearts_pack').type, 'emoji');
  assert.equal(core.parseTelegramLink('tg://addstickers?set=abc_pack').shortName, 'abc_pack');
  assert.equal(core.parseTelegramLink('дивись https://t.me/addstickers/abc_pack круто').shortName, 'abc_pack');
  assert.equal(core.parseTelegramLink('https://example.com/addstickers/x'), null);
  assert.equal(core.parseTelegramLink(''), null);
});

test('translit + fuzzy search finds Холостяк by kholostyak and typo', () => {
  const pack = { title: 'Холостяк 2026', author: 'Кря', shortName: 'bachelor_26_ua',
    tags: core.generateTags({ title: 'Холостяк 2026', theme: 'love', type: 'stickers', language: 'uk' }) };
  assert.ok(core.searchScore(pack, 'холостяк') > 0);
  assert.ok(core.searchScore(pack, 'kholostyak') > 0);
  assert.ok(core.searchScore(pack, 'холостя') > 0);
  assert.ok(core.searchScore(pack, 'любов') > 0);
  assert.ok(core.searchScore(pack, 'love') > 0);
  assert.equal(core.searchScore(pack, 'трактор'), 0);
});

test('banned words: whole tokens only, no false positive on доставка', () => {
  assert.equal(core.containsBanned('Доставка піци'), null);
  assert.equal(core.containsBanned('Найкраще казино'), 'казино');
  assert.equal(core.containsBanned('casino bonus'), 'casino');
});

test('validateSubmission: duplicate, type mismatch, agree required', () => {
  const existing = [{ shortName: 'bachelor_26_ua' }];
  const base = { url: 'https://t.me/addstickers/new_pack', type: 'stickers', theme: 'love', language: 'uk', agree: true };
  assert.equal(core.validateSubmission(base, existing).ok, true);
  assert.ok(core.validateSubmission({ ...base, url: 'https://t.me/addstickers/bachelor_26_ua' }, existing).errors.includes('duplicate'));
  assert.ok(core.validateSubmission({ ...base, type: 'emoji' }, existing).errors.includes('type_mismatch'));
  assert.ok(core.validateSubmission({ ...base, agree: false }, existing).errors.includes('no_agree'));
  assert.ok(core.validateSubmission({ ...base, theme: 'nope' }, existing).errors.includes('bad_theme'));
});

test('language filter: no-text packs visible in both', () => {
  assert.equal(core.langMatches({ language: 'uk' }, 'uk'), true);
  assert.equal(core.langMatches({ language: 'uk' }, 'en'), false);
  assert.equal(core.langMatches({ language: 'none' }, 'en'), true);
  assert.equal(core.langMatches({ language: 'none' }, 'uk'), true);
});

test('rating + best ordering: votes, then average, then clicks', () => {
  const ratings = [
    { packId: 'a', stars: 5 }, { packId: 'a', stars: 4 },
    { packId: 'b', stars: 5 },
  ];
  assert.deepEqual(core.ratingOf(ratings, 'a'), { average: 4.5, votes: 2, fiveStars: 1 });
  assert.deepEqual(core.ratingOf(ratings, 'zzz'), { average: 0, votes: 0, fiveStars: 0 });
  const packs = [
    { id: 'b', rating: core.ratingOf(ratings, 'b'), clicks: 99 },
    { id: 'a', rating: core.ratingOf(ratings, 'a'), clicks: 0 },
  ].sort(core.compareBest);
  assert.equal(packs[0].id, 'a');
});

test('account status thresholds', () => {
  assert.equal(core.accountStatus(0), 'user');
  assert.equal(core.accountStatus(1), 'creator');
  assert.equal(core.accountStatus(5), 'creator');
  assert.equal(core.accountStatus(6), 'master');
});

test('tags include theme synonyms both languages', () => {
  const tags = core.generateTags({ title: 'Троянди', theme: 'love', type: 'emoji', language: 'uk' });
  assert.ok(tags.includes('любов') && tags.includes('love') && tags.includes('emoji') && tags.includes('troyandy'));
});

test('search finds by description, theme and type; tags from desc', () => {
  const pack = { title: 'Троянди', desc: 'романтика для побачення', author: 'Кря',
    shortName: 'roses_pack', theme: 'love', type: 'emoji', language: 'uk',
    tags: core.generateTags({ title: 'Троянди', theme: 'love', type: 'emoji', language: 'uk', desc: 'романтика для побачення' }) };
  assert.ok(core.searchScore(pack, 'побачення') > 0);
  assert.ok(core.searchScore(pack, 'любов') > 0);
  assert.ok(core.searchScore(pack, 'емодзі') > 0);
  assert.ok(pack.tags.includes('побачення'));
});

test('validateTags cleans, dedupes, drops banned', () => {
  assert.deepEqual(core.validateTags([' Коти ', 'коти', 'casino', 'x', 'Меми']),
    ['Коти', 'Меми']);
  assert.equal(core.validateTags('nope'), null);
});

test('validateSubmission rejects banned name/desc', () => {
  const base = { url: 'https://t.me/addstickers/new_pack', type: 'stickers', theme: 'love', language: 'uk', agree: true };
  assert.ok(core.validateSubmission({ ...base, desc: 'найкраще казино' }, []).errors.includes('banned_content'));
  assert.equal(core.validateSubmission({ ...base, desc: 'доставка піци' }, []).ok, true);
});
