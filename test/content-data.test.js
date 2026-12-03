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
