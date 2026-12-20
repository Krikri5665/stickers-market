'use strict';
// Frontend must be a visual copy of the prototype, wired to the real API.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const pub = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('index.html carries the prototype screens and glass menu', () => {
  const html = pub('index.html');
  for (const id of ['homeView','topStrip','themes','bestGrid','searchPage','catalogPage',
                    'addPage','profilePage','packPage','overlay','reportOverlay','toast'])
    assert.ok(html.includes(`id="${id}"`), id);
  for (const tab of ['home','search','random','add','profile'])
    assert.ok(html.includes(`data-tab="${tab}"`), tab);
  assert.ok(html.includes('kri_support_bot'));
  assert.ok(html.includes('Unbounded') && html.includes('Manrope'));
});

test('styles.css is the prototype style (mesh, gradients, Liquid Glass nav)', () => {
  const css = pub('styles.css');
  for (const needle of ['--mesh', '--nav-glass', '.bottom-nav', '.top-card',
                        '.theme', '.cta-mini', '.award', '.type-card',
                        'backdrop-filter', 'prefers-color-scheme: dark'])
    assert.ok(css.includes(needle), needle);
  assert.ok(css.length > 40000, 'full prototype stylesheet, not a simplified one');
});

test('app.js uses server API, not localStorage packs/ratings', () => {
  const js = pub('app.js');
  for (const needle of ['/api/packs?lang=all', '/api/me', '/rate', '/open', '/click',
                        '/tags', 'mapPack', 'telegram_not_configured', 'renderAddTypeChoice',
                        'awardsData', 'updateCtaMorph'])
    assert.ok(js.includes(needle), needle);
  assert.ok(!js.includes('MY_PACKS_KEY'), 'no local user packs');
  assert.ok(!js.includes('stickers-market:rating:'), 'no local ratings');
  assert.ok(!js.includes('data:image'), 'no embedded fake assets');
});
