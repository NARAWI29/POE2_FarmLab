'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/tsv.js');
const Farm = require('../farm-core.js');

const snap = { league: 'Forbidden Rites', fetchedAt: '2026-12-01T11:00:00.000Z', exaltedPerDivine: 400, chaosPerDivine: 13 };
const map = (id, tier, minutes, drops, content = 'Ritual') => ({
  id, status: 'done', startedAt: '2026-12-01T10:00:00.000Z', finishedAt: 'x', durationMs: minutes * 60000,
  waystone: { tier }, tabletSnapshot: [{ contentType: content, name: content + ' Tablet', mods: [], usesLeft: 5, maxUses: 10 }],
  drops, priceSnapshot: snap,
});
const session = {
  id: 'abcdef12-3456', status: 'done', startedAt: '2026-12-01T17:30:00.000Z', endedAt: '2026-12-01T18:30:00.000Z',
  maps: [
    map('m1', 15, 6, { a: { name: 'Divine Orb', category: 'Currency', qty: 1, price: 400 } }),
    map('m2', 16, 7, { a: { name: 'Exalted Orb', category: 'Currency', qty: 200, price: 1 } }, 'Breach'),
    map('m3', 15, 5, {}),
    { id: 'm4', status: 'active', waystone: { tier: 1 } }, // unfinished: ignored
  ],
};

test('header matches the Sheet input columns A-K', () => {
  assert.deepEqual(T.COLUMNS, ['Date', 'League', 'Strategy / Mechanic', 'Map tier', 'Maps run', 'Time (min)',
    'Input cost (div)', 'Gross loot sold (div)', 'Unsold value (div)', 'Deaths', 'Notes']);
});

test('session row: 11 cells, values in Divine, estimated value in Unsold (I) by default', () => {
  const row = T.sessionRow(session, { timeZone: 'Asia/Bangkok' });
  assert.equal(row.length, 11);
  const [date, league, strategy, tier, maps, minutes, input, gross, unsold, deaths, notes] = row;
  assert.equal(date, '2026-12-02'); // 17:30 UTC is already the 2nd in Bangkok
  assert.equal(league, 'Forbidden Rites');
  assert.equal(strategy, 'Ritual + Breach');
  assert.equal(tier, '15');
  assert.equal(maps, '3');
  assert.equal(minutes, '60');
  assert.equal(input, '');
  assert.equal(gross, '');
  assert.equal(unsold, '1.5'); // 400 ex + 200 ex at 400 ex/div
  assert.equal(deaths, '');
  assert.match(notes, /in-map 18\.0 min/);
  assert.match(notes, /tiers 15-16/);
});

test('session row: option to put value in Gross sold (H), with input cost and deaths', () => {
  const row = T.sessionRow(session, { timeZone: 'UTC', valueColumn: 'H', inputCostDivine: 0.25, deaths: 2 });
  assert.equal(row[0], '2026-12-01');
  assert.equal(row[6], '0.25');
  assert.equal(row[7], '1.5');
  assert.equal(row[8], '');
  assert.equal(row[9], '2');
});

test('maps without an Ex/Div rate are excluded and flagged', () => {
  const s = structuredClone(session);
  s.maps[0].priceSnapshot = null;
  const row = T.sessionRow(s, { timeZone: 'UTC' });
  assert.equal(row[8], '0.5');
  assert.match(row[10], /1 map\(s\) without Ex\/Div rate/);
});

test('toTSV joins with tabs and refuses rows that would spill into formula columns L-N', () => {
  const tsv = T.toTSV([T.sessionRow(session, { timeZone: 'UTC' })]);
  assert.equal(tsv.split('\t').length, 11);
  assert.ok(!tsv.includes('\n'));
  assert.throws(() => T.toTSV([[...T.sessionRow(session), 'extra']]), /exactly 11/);
});

test('text cells cannot inject formulas or break the row', () => {
  assert.equal(T.text('=IMPORTXML("x")'), "'=IMPORTXML(\"x\")");
  assert.equal(T.text('a\tb\nc'), 'a b c');
  assert.equal(T.text('-5 loss'), "'-5 loss");
  assert.equal(T.num(-0.5), '-0.5'); // numbers stay numbers
  assert.equal(T.num(1234.56789), '1234.5679');
  assert.equal(T.num('abc'), '');
});

test('farm batch row uses Farm.netValue (tablet cost -> G, drop value -> I)', () => {
  const batch = Farm.fresh();
  Object.assign(batch, { name: 'Test =1', city: 'Hideout', content: 'Ritual', maps: 10, tier: 16, updatedAt: '2026-12-01T00:00:00.000Z',
    priceSnapshot: { leagueName: 'Forbidden Rites' } });
  batch.tablets[0] = { type: 'Ritual', mods: '', usesPerTablet: 10, priceDivine: 0.1 };
  batch.loot = [{ group: 'currency', name: 'Divine Orb', quantity: 2 }];
  const cache = { items: { 'Divine Orb': { divine: 1 } } };
  const net = Farm.netValue(batch, { tabletItems: [] }, cache);
  const row = T.batchRow(batch, net, { timeZone: 'UTC' });
  assert.equal(row.length, 11);
  assert.deepEqual(row.slice(0, 9), ['2026-12-01', 'Forbidden Rites', 'Ritual', '16', '10', '', '0.1', '', '2']);
  assert.match(row[10], /^Test =1 · Hideout/);
});
