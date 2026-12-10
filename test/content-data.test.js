const test = require('node:test');
const assert = require('node:assert');
const D = require('../lib/content-data.js');
const gen = require('../data/content-items.generated.json');
const tab = require('../data/tablet-stats.generated.json');

test('generated files have the expected schema', () => {
  assert.ok(gen.gameVersion && gen.contents && gen.items);
  for (const [name, it] of Object.entries(gen.items)) {
    assert.ok(Array.isArray(it.dropSources) && it.dropSources.length, name);
    for (const d of it.dropSources) assert.ok(['high', 'medium'].includes(d.confidence), name);
  }
  assert.ok(tab.bases.length && tab.mods.prefix && tab.mods.suffix && Array.isArray(tab.uniqueTablets));
});

test('usesFromImplicit reads "N uses remaining"', () => {
  assert.equal(D.usesFromImplicit(['Adds Abysses to a Map / 1 uses remaining']), 1);
  assert.equal(D.usesFromImplicit(['nothing']), null);
});

test('merge: generated items + manual override, tablets from tablet stats', () => {
  const manual = { currency: [], contentTypes: { Abyss: [] }, tabletItems: [{ type: 'Cruel Hegemony', name: 'X', usesPerTablet: 7 }] };
  const cfg = D.merge(manual, gen, tab);
  assert.ok(cfg.extraItems.Abyss.some(e => e.name === 'Omen of Light'));
  assert.ok(cfg.uniqueItems.Abyss.some(e => e.name === 'Grip of Kulemak'));
  assert.ok(!Object.values(cfg.uniqueItems).flat().some(e => e.name === 'Mageblood'));
  const uc = cfg.tabletItems.find(t => t.type === 'Unforeseen Consequences');
  assert.equal(uc.usesPerTablet, 1);
  assert.equal(uc.name, 'Unforeseen Consequences Abyss Precursor Tablet');
  assert.equal(cfg.tabletItems.find(t => t.type === 'Cruel Hegemony').usesPerTablet, 7);
  const medium = Object.entries(cfg.confidence).flatMap(([c, m]) => Object.entries(m).filter(([, v]) => v === 'medium').map(([n]) => [c, n]));
  assert.ok(medium.length > 0 && D.isUnconfirmed(cfg, ...medium[0]));
});

test('pipeline helpers: confidence rules, unchanged check, parseP2db', async () => {
  const m = await import('../scripts/update-content-data.mjs');
  const r = m.rateDropSources([{ content: 'Abyss', evidence: ['poe2db-item'] }, { content: 'Ritual', evidence: ['scout-category'] }]);
  assert.deepEqual(r.map(d => [d.content, d.confidence]), [['Abyss', 'high']]);
  assert.equal(m.rateDropSources([{ content: 'Ritual', evidence: ['scout-category'] }])[0].confidence, 'medium');
  assert.equal(m.rateDropSources([{ content: 'Breach', evidence: ['poe2db-list', 'ninja-type'] }])[0].confidence, 'high');
  assert.ok(m.sameData({ a: 1, generatedAt: 'x' }, { a: 1, generatedAt: 'y' }));
  assert.ok(!m.sameData({ a: 1 }, { a: 2 }));
  assert.equal(typeof m.parseP2db, 'function');
  assert.doesNotThrow(() => m.parseP2db('<html><body></body></html>'));
});

test('load(): generated files are optional, contentDrops.json is required', async () => {
  const manual = require('../contentDrops.json');
  const ok = body => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  const miss = () => Promise.resolve({ ok: false, status: 404 });
  D.reset();
  const onlyManual = await D.load(url => (url === 'contentDrops.json' ? ok(manual) : miss()));
  assert.ok(onlyManual.tabletItems.length === manual.tabletItems.length && onlyManual.currency.length);
  D.reset();
  const full = await D.load(url => (url === 'contentDrops.json' ? ok(manual) : url.includes('content-items') ? ok(gen) : ok(tab)));
  assert.equal(full.tabletItems.find(t => t.type === 'The Grand Project').usesPerTablet, 1);
  assert.ok(full.extraItems.Abyss.length > 0);
  D.reset();
  await assert.rejects(D.load(() => miss()));
  D.reset();
});

test('contentDrops.json has no unsourced Ritual uniques and no hard-coded tablet uses', () => {
  const manual = require('../contentDrops.json');
  assert.ok(!JSON.stringify(manual).includes('Mageblood'));
  assert.ok(manual.tabletItems.every(t => t.usesPerTablet === undefined));
});

test('tablet stats augment the catalog without duplicating hand-checked mods', () => {
  const T = require('../lib/tablet-stats.js');
  const catalog = { common: [{ text: '(8—12)% increased Rarity of Items found in Map' }], types: { Abyss: { mods: [] }, 'Unforeseen Consequences': { mods: [] } }, excluded: [] };
  const stats = { mods: {
    prefix: [{ gameId: 'a', text: '(8-12)% increased Rarity of Items found in Map', appliesTo: ['All'] }, { gameId: 'b', text: '(25-35)% increased Gold found in Map', appliesTo: ['All'] }],
    suffix: [{ gameId: 'c', text: 'Map has (20-40)% chance to contain four additional Abysses', appliesTo: ['Abyss'] }, { gameId: 'd', text: 'x', appliesTo: [] }],
  }, uniqueTablets: [{ name: 'Unforeseen Consequences', implicit: ['Adds Abysses to a Map / 1 uses remaining'] }] };
  assert.equal(T.augment(catalog, stats).added, 2);
  const gold = catalog.common.find(m => m.id === 'gen-b');
  assert.deepEqual([gold.min, gold.max, gold.unit, gold.template, gold.side], [25, 35, '%', '{value}% increased Gold found in Map', 'Prefix']);
  assert.equal(catalog.types.Abyss.mods[0].side, 'Suffix');
  assert.equal(catalog.types['Unforeseen Consequences'].usesPerTablet, 1);
  assert.equal(T.augment(catalog, stats).added, 0);
});

test('PR summary lists changes and warns when poe2db looks blocked', async () => {
  const s = await import('../scripts/content-pr-summary.mjs');
  const text = s.summarize({ from: '0.5', to: '1.0', contents: { added: ['Heist'], removed: [] }, items: { added: [], removed: [], moved: [{ name: 'X', from: 'Ritual', to: 'Abyss' }] }, tablets: {} },
    { stale: [], missingPages: ['Breach: https://poe2db.tw/us/Breach -> HTTP 403'], unmatchedCategories: ['newthing'] });
  assert.match(text, /Heist/); assert.match(text, /X: Ritual → Abyss/); assert.match(text, /newthing/); assert.match(text, /npm run data:update/);
  assert.doesNotMatch(s.summarize({ contents: {}, items: {}, tablets: {} }, { stale: [], missingPages: [] }), /data:update/);
});

test('parseP2db reads item and unique cards from poe2db HTML', async () => {
  const { parseP2db } = await import('../scripts/update-content-data.mjs');
  const html = '<div id="AbyssItem" class="tab-pane fade"><h5 class="card-header">Abyss Item /2</h5>'
    + '<div class="col"><div class="flex-grow-1 ms-2"><a href="/us/Omen_of_Light">Omen of Light</a></div></div>'
    + '<div class="col"><div class="flex-grow-1 ms-2"><div><a href="/us/X">Kulemak&#039;s Invitation</a></div></div></div>'
    + '<div id="AbyssUnique" class="tab-pane fade"><h5 class="card-header">Abyss Unique</h5>'
    + '<div class="col"><span class="uniqueName">Unforeseen Consequences</span><span class="uniqueTypeLine">Abyss Tablet</span>'
    + '<div class="implicitMod">Adds Abysses to a Map</div><div class="implicitMod">1 uses remaining</div><div class="explicitMod">Map has 1 additional Abyss</div></div>'
    + '<div id="markContent"></div>';
  const cards = parseP2db(html);
  assert.equal(cards.length, 2);
  assert.deepEqual([cards[0].header, cards[0].counted, cards[0].items.map(i => i.name)], ['Abyss Item', true, ['Omen of Light', "Kulemak's Invitation"]]);
  const u = cards[1].items[0];
  assert.deepEqual([cards[1].header, u.name, u.typeLine, u.implicit.length, u.explicit[0]], ['Abyss Unique', 'Unforeseen Consequences', 'Abyss Tablet', 2, 'Map has 1 additional Abyss']);
});

test('tablet stats: wording variants count as the same mod; saved generated ids map to the catalog mod', () => {
  const T = require('../lib/tablet-stats.js');
  const catalog = { common: [{ id: 'common-9', text: 'Map contains 1 additional Summoning Circles' }], types: { Breach: { mods: [] } }, excluded: [] };
  const stats = { mods: { prefix: [{ gameId: 'TowerAdditionalStoneCircle', text: 'Map contains an additional Summoning Circle', appliesTo: ['All'] }], suffix: [] },
    bases: [{ name: 'Breach Tablet', content: 'Breach', uses: 10 }] };
  assert.equal(T.augment(catalog, stats).added, 0);
  assert.deepEqual(catalog.common[0].idAliases, ['gen-TowerAdditionalStoneCircle']);
  assert.equal(catalog.types.Breach.usesPerTablet, 10);
});

test('real data: augment adds no duplicate of a hand-checked mod', () => {
  const T = require('../lib/tablet-stats.js');
  const vm = require('node:vm');
  const fs = require('node:fs');
  const ctx = { globalThis: {} }; ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(require.resolve('../tablet-catalog.js'), 'utf8'), ctx);
  const catalog = ctx.TABLET_CATALOG;
  const before = [...catalog.common, ...Object.values(catalog.types).flatMap(t => t.mods || [])].map(m => T.norm(m.text));
  T.augment(catalog, tab);
  const added = [...catalog.common, ...Object.values(catalog.types).flatMap(t => t.mods || [])].filter(m => m.generated);
  for (const m of added) assert.ok(!before.includes(T.norm(m.text)), 'duplicate: ' + m.text);
  assert.ok(added.length < 5, 'unexpectedly many generated mods: ' + added.length);
});
