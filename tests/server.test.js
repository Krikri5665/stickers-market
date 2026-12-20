'use strict';
// Integration: real server, temp DATA_DIR, no Telegram token.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('server: packs, search, global rating, open/click, me, add without token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-test-'));
  const port = 18741;
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: dir, TELEGRAM_BOT_TOKEN: '' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  const dev = { 'Content-Type': 'application/json', 'X-Device-Id': 'test-device-1' };
  try {
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    const home = await (await fetch(base + '/')).text();
    assert.ok(home.includes('STICKERS') && home.includes('topStrip'));
    const all = await (await fetch(base + '/api/packs?lang=all', { headers: dev })).json();
    assert.equal(all.packs.length, 1);
    assert.equal(all.packs[0].title, 'Холостяк 2026');
    assert.equal(all.packs[0].examples.length, 3);
    assert.ok(all.packs[0].logo);
    const found = await (await fetch(base + '/api/packs?lang=uk&q=kholostyak')).json();
    assert.equal(found.packs[0].id, 'bachelor_26_ua');
    const byDesc = await (await fetch(base + '/api/packs?lang=uk&q=' + encodeURIComponent('погуляємо'))).json();
    assert.equal(byDesc.packs.length, 1);
    let r = await fetch(base + '/api/packs/bachelor_26_ua/rate',
      { method: 'POST', headers: dev, body: JSON.stringify({ stars: 5 }) });
    let j = await r.json();
    assert.equal(j.pack.rating.votes, 1);
    assert.equal(j.pack.myRating, 5);
    r = await fetch(base + '/api/packs/bachelor_26_ua/rate',
      { method: 'POST', headers: dev, body: JSON.stringify({ stars: 1 }) });
    assert.equal(r.status, 409); // one-time rating
    await fetch(base + '/api/packs/bachelor_26_ua/open', { method: 'POST', headers: dev, body: '{}' });
    await fetch(base + '/api/packs/bachelor_26_ua/click', { method: 'POST', headers: dev, body: '{}' });
    const me = await (await fetch(base + '/api/me', { headers: dev })).json();
    assert.equal(me.stats.opened, 1);
    r = await fetch(base + '/api/packs', { method: 'POST', headers: dev, body: JSON.stringify({
      url: 'https://t.me/addstickers/some_pack', type: 'stickers', theme: 'love',
      language: 'uk', name: 'Тест', desc: '', agree: true }) });
    j = await r.json();
    assert.equal(r.status, 503);
    assert.equal(j.error, 'telegram_not_configured'); // honest, no fake pack
  } finally {
    proc.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
