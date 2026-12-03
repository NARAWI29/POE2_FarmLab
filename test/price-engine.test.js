'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/price-engine.js');

const D = P.DIVINE_ID, E = P.EXALTED_ID, C = P.CHAOS_ID;
const REGAL = 'Metadata/Items/Currency/CurrencyUpgradeMagicToRare';
const close = (actual, expected, rel = 1e-9) => assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * rel, `${actual} !~ ${expected}`);

// Real volumes from the GGG snapshot of 2026-12-03 01:00 UTC, league "Forbidden Rites".
const PAIRS = [
  [E, D, 70529, 189, 1],
  [REGAL, D, 780, 6, 1],
  [E, REGAL, 236, 332, 1], // thin, manipulated hour: implies ~4x cheaper than the Divine route
];

test('GGG: exalted per divine is the volume ratio of the Ex/Div market', () => {
  const g = P.gggPrices(PAIRS);
  close(g.exaltedPerDivine, 70529 / 189);
  assert.equal(g.items[D].divine, 1);
  close(g.items[E].divine, 189 / 70529);
});

test('GGG: Regal Orb via Divine matches poe.ninja (~0.0077), conflicting thin Ex route is dropped', () => {
  const g = P.gggPrices(PAIRS);
  const regal = g.items[REGAL];
  close(regal.divine, 6 / 780); // 0.00769
  assert.equal(regal.routeConflict, true);
  assert.equal(regal.routes.length, 2);
  assert.equal(regal.lowVolume, false);
});

test('GGG: agreeing routes are volume-weighted', () => {
  const g = P.gggPrices([[E, D, 4000, 10, 1], [C, D, 100, 10, 1], [C, E, 1000, 4000, 1]]);
  // via div: 10/100 = 0.1 (w=10). via ex: 4000/1000/400 = 0.01 -> conflict. Use agreeing data instead:
  const g2 = P.gggPrices([[E, D, 4000, 10, 1], [C, D, 100, 10, 1], [C, E, 100, 4400, 1]]);
  // via div 0.1 (w 10); via ex 4400/100/400 = 0.11 (w 11) -> (0.1*10 + 0.11*11)/21
  close(g2.items[C].divine, (0.1 * 10 + 0.11 * 11) / 21);
  assert.equal(g2.items[C].routeConflict, false);
  assert.equal(g.items[C].routeConflict, true);
});

test('GGG: thin markets are flagged lowVolume', () => {
  const g = P.gggPrices([[REGAL, D, 50, 1, 1]], { minDivineVolume: 2 });
  assert.equal(g.items[REGAL].lowVolume, true);
});

test('reconcile: GGG primary, comparators within 10% -> ok', () => {
  const r = P.reconcile({ ggg: 0.0077, ninja: 0.007696, scout: 0.0074 });
  assert.equal(r.divine, 0.0077);
  assert.equal(r.source, 'ggg');
  assert.equal(r.status, 'ok');
  assert.ok(r.spread > 0 && r.spread < 0.1);
});

test('reconcile: the Regal Orb incident (scout ~half) keeps GGG and warns', () => {
  const r = P.reconcile({ ggg: 0.0077, ninja: 0.0077, scout: 0.0036 });
  assert.equal(r.divine, 0.0077);
  assert.equal(r.status, 'warn');
  assert.ok(r.deviations.scout < -0.5);
  assert.match(r.warnings.join(' '), /scout/);
});

test('reconcile: exactly 10% is still ok, just above is warn', () => {
  assert.equal(P.reconcile({ ggg: 1, ninja: 1.1 }).status, 'ok');
  assert.equal(P.reconcile({ ggg: 1, ninja: 1.1001 }).status, 'warn');
});

test('reconcile: no GGG (e.g. uniques) -> median of ninja and scout', () => {
  const r = P.reconcile({ ninja: 150, scout: 146 });
  assert.equal(r.divine, 148);
  assert.equal(r.source, 'median(ninja,scout)');
  assert.equal(r.status, 'ok');
  const far = P.reconcile({ ninja: 6715, scout: 4836 });
  assert.equal(far.status, 'warn');
});

test('reconcile: GGG low volume becomes comparator only', () => {
  const r = P.reconcile({ ggg: 0.5, gggLowVolume: true, ninja: 1, scout: 1.02 });
  assert.equal(r.divine, 1.01);
  assert.equal(r.source, 'median(ninja,scout)');
  assert.ok(r.warnings.some(w => /volume/.test(w)));
});

test('reconcile: single source and no source', () => {
  assert.equal(P.reconcile({ scout: 3 }).status, 'single-source');
  assert.equal(P.reconcile({ ggg: 2 }).status, 'ggg-only');
  const none = P.reconcile({ ninja: 0, scout: NaN });
  assert.equal(none.status, 'no-price');
  assert.equal(none.divine, null);
});

test('median and spread', () => {
  assert.equal(P.median([3, 1, 2]), 2);
  assert.equal(P.median([1, 3]), 2);
  assert.equal(P.median([]), null);
  assert.equal(P.spread([1]), null);
  close(P.spread([1, 1.2], 1), 0.2);
});

test('pickNinjaUnique prefers uncorrupted, most listed line', () => {
  const rows = [
    { name: 'Mageblood', divine: 300, listings: 2, corrupted: true },
    { name: 'Mageblood', divine: 150, listings: 5238, corrupted: false },
    { name: 'Mageblood', divine: 170, listings: 10, corrupted: false },
  ];
  assert.equal(P.pickNinjaUnique(rows, 'Mageblood').divine, 150);
  assert.equal(P.pickNinjaUnique(rows, 'Headhunter'), null);
});

test('buildCache keeps the v1 shape and adds sources/spread', () => {
  const ggg = P.gggPrices([...PAIRS, [C, D, 1350, 100, 1]]);
  const cache = P.buildCache({
    league: 'Forbidden Rites',
    fetchedAt: '2026-12-03T02:00:00.000Z',
    catalog: [
      { name: 'Divine Orb', category: 'currency', kind: 'currency' },
      { name: 'Exalted Orb', category: 'currency', kind: 'currency' },
      { name: 'Chaos Orb', category: 'currency', kind: 'currency' },
      { name: 'Regal Orb', category: 'currency', kind: 'currency', quantity: 9 },
      { name: 'Mageblood', category: 'accessory', kind: 'unique' },
      { name: 'Nothing Priced', category: 'currency', kind: 'currency' },
    ],
    ggg: { ...ggg, fetchedAt: '2026-12-03T02:00:00.000Z', hours: [1796259600] },
    gggNames: { [D]: 'Divine Orb', [E]: 'Exalted Orb', [C]: 'Chaos Orb', [REGAL]: 'Regal Orb' },
    ninja: { fetchedAt: 'n', prices: { 'Regal Orb': 0.007696, 'Mageblood': 150, 'Exalted Orb': 0.002471 } },
    scout: { fetchedAt: 's', prices: { 'Regal Orb': 0.0036, 'Mageblood': 146 }, exaltedPerDivine: 434.5 },
  });
  assert.equal(cache.schema, 2);
  assert.equal(cache.leagueName, 'Forbidden Rites');
  assert.equal(cache.provider, 'GGG Exchange + poe.ninja + POE2 Scout');
  const regal = cache.items['Regal Orb'];
  for (const key of ['name', 'category', 'exalted', 'divine', 'kind', 'quantity', 'chaos']) assert.ok(key in regal, key);
  close(regal.divine, 6 / 780);
  assert.equal(regal.price.status, 'warn');
  assert.equal(regal.quantity, 9);
  close(cache.rates.exaltedPerDivine, 70529 / 189);
  close(cache.rates.chaosPerDivine, 1350 / 100);
  close(regal.exalted, regal.divine * cache.rates.exaltedPerDivine);
  assert.equal(cache.items['Mageblood'].divine, 148);
  assert.equal(cache.items['Mageblood'].price.source, 'median(ninja,scout)');
  assert.equal(cache.items['Nothing Priced'], undefined);
  assert.ok(cache.warnings.some(w => w.startsWith('Regal Orb')));
  // Exalted: GGG 373 vs ninja 404.7 vs scout 434.5 per div -> >10% apart -> warning on the rate itself
  assert.equal(cache.rates.exaltedSource.status, 'warn');
});

test('buildCache works with GGG missing (day-one fallback)', () => {
  const cache = P.buildCache({
    league: 'Conquerors of Wraeclast',
    catalog: [{ name: 'Chaos Orb', category: 'currency' }, { name: 'Exalted Orb', category: 'currency' }],
    ggg: null,
    ninja: null,
    scout: { fetchedAt: 's', prices: { 'Chaos Orb': 0.08, 'Exalted Orb': 0.0025 } },
  });
  assert.equal(cache.provider, 'POE2 Scout');
  assert.equal(cache.items['Chaos Orb'].price.status, 'single-source');
  close(cache.rates.chaosPerDivine, 12.5);
  close(cache.rates.exaltedPerDivine, 400);
});

test('mergeNames: official names win, scout fills ids missing from the game files', () => {
  const NEW = 'Metadata/Items/Currency/CurrencyNewIn1_0';
  const { names, filled } = P.mergeNames(
    { [D]: 'Divine Orb' },
    { [D]: 'Divine Orb (scout spelling)', [NEW]: 'Orb of Conquest', bad: '' },
  );
  assert.equal(names[D], 'Divine Orb');
  assert.equal(names[NEW], 'Orb of Conquest');
  assert.deepEqual(filled, [NEW]);
  assert.equal(names.bad, undefined);
  assert.deepEqual(P.mergeNames(null, null), { names: {}, filled: [] });
});

test('buildCache prices a launch-day currency through a scout-filled name', () => {
  const NEW = 'Metadata/Items/Currency/CurrencyNewIn1_0';
  const ggg = P.gggPrices([[E, D, 4000, 10, 1], [NEW, D, 100, 5, 1]]);
  const { names } = P.mergeNames({ [D]: 'Divine Orb', [E]: 'Exalted Orb' }, { [NEW]: 'Orb of Conquest' });
  const cache = P.buildCache({ league: 'Conquerors of Wraeclast', catalog: [{ name: 'Orb of Conquest', category: 'currency' }], ggg, gggNames: names, ninja: null, scout: { fetchedAt: 's', prices: { 'Orb of Conquest': 0.05 } } });
  assert.equal(cache.items['Orb of Conquest'].price.source, 'ggg');
  close(cache.items['Orb of Conquest'].divine, 0.05);
});
