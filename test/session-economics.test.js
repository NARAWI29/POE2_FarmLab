'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../lib/session-economics.js');
const P = require('../lib/price-engine.js');
const T = require('../lib/tsv.js');
const Sheet = require('../lib/sheet-sync.js');
const { MemoryStorage } = require('./helpers.js');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const snap = { league: 'Forbidden Rites', fetchedAt: '2026-12-01T11:00:00.000Z', exaltedPerDivine: 400, chaosPerDivine: 13 };
const at = min => new Date(Date.UTC(2026, 11, 1, 10, 0) + min * 60000).toISOString();
const map = (id, start, end, drops, extra = {}) => ({
  id, status: 'done', startedAt: at(start), finishedAt: at(end), durationMs: (end - start) * 60000,
  waystone: { tier: 15 }, tabletSnapshot: [{ name: 'Breach Tablet', contentType: 'Breach', maxUses: 10, usesLeft: 5, mods: [] }],
  drops, priceSnapshot: snap, ...extra,
});
const ex = (qty, priceEx, name = 'Exalted Orb') => ({ name, category: 'Currency', qty, price: priceEx });

test('time: pauses are excluded from in-map time; idle = wall - in-map - paused', () => {
  const m = map('a', 0, 20, {}, { pauses: [{ at: at(5), resumedAt: at(10) }] });
  delete m.durationMs;
  assert.equal(E.pausedMs(m), 5 * 60000);
  assert.equal(E.activeMs(m), 15 * 60000);
  const s = { startedAt: at(0), endedAt: at(60), maps: [m, map('b', 30, 40, {})] };
  assert.deepEqual(E.sessionTimes(s), { wallMs: 3600000, inMapMs: 25 * 60000, pausedMs: 5 * 60000, idleMs: 30 * 60000 });
  // an open pause on an unfinished map counts until "now"
  const open = { startedAt: at(0), pauses: [{ at: at(2), resumedAt: null }] };
  assert.equal(E.isPaused(open), true);
  assert.equal(E.activeMs(open, Date.parse(at(10))), 2 * 60000);
});

test('time: legacy maps (durationMs only, no pauses) keep their stored duration', () => {
  const legacy = { status: 'done', startedAt: at(0), finishedAt: 'x', durationMs: 7 * 60000 };
  assert.equal(E.activeMs(legacy), 7 * 60000);
});

test('input cost: waystone per map + tablet price / uses + extra; unknown tablet prices are reported', () => {
  const s = { economics: { waystoneCostDivine: 0.01, extraCostDivine: 0.5 }, maps: [map('a', 0, 5, {}), map('b', 5, 10, {})] };
  const prices = { items: { 'Breach Tablet': { divine: 0.2 } } };
  const c = E.inputCost(s, prices);
  close(c.divine, 0.02 + 2 * 0.02 + 0.5);
  assert.equal(c.complete, true);
  const none = E.inputCost(s, null);
  assert.equal(none.complete, false);
  assert.deepEqual(none.missing, ['Breach Tablet']);
  assert.equal(E.inputCost({ maps: [] }).configured, false);
});

test('metrics: sales go to H, rest of the drops to I, realization vs estimate, Net / Div per hour / ROI', () => {
  const s = {
    startedAt: at(0), endedAt: at(60),
    economics: { waystoneCostDivine: 0.1, extraCostDivine: 0 },
    maps: [map('a', 0, 20, { x: ex(400, 1), d: ex(1, 400, 'Divine Orb') }, { deaths: 1 }), map('b', 25, 45, { x: ex(400, 1) }, { deaths: 0, failed: true })],
    sales: [{ name: 'Exalted Orb', qty: 400, divine: 0.9 }],
  };
  const prices = { items: { 'Breach Tablet': { divine: 1 }, 'Exalted Orb': { price: { gggVolumeDivine: 500 } }, 'Divine Orb': { price: { gggVolumeDivine: 1 } } } };
  const m = E.metrics(s, { prices, baselineDivPerHour: 1, now: Date.parse(at(60)) });
  close(m.estimatedDivine, 3); // 800 Ex = 2 div + 1 Divine
  close(m.soldDivine, 0.9);
  close(m.unsoldDivine, 2); // 400 Ex left (1 div) + Divine (1 div)
  close(m.unsoldLiquidDivine, 1 * 1 + 1 * 0.7);
  close(m.realization, 0.9);
  close(m.cost.divine, 0.2 + 0.2);
  close(m.grossDivine, 2.9);
  close(m.netDivine, 2.5);
  close(m.divPerHour, 2.5);
  close(m.roi, 2.5 / 0.4);
  close(m.vsBaseline, 1.5);
  assert.equal(m.deaths, 1);
  assert.equal(m.failedMaps, 1);
});

test('metrics: deaths unknown when no map recorded them; no cost -> no ROI', () => {
  const m = E.metrics({ startedAt: at(0), endedAt: at(10), maps: [map('a', 0, 5, { x: ex(4, 1) })] });
  assert.equal(m.deaths, null);
  assert.equal(m.roi, null);
  assert.equal(m.hasSales, false);
});

test('liquidity haircut from GGG volume', () => {
  assert.deepEqual(P.liquidity({ gggVolumeDivine: 80 }), { factor: 1, label: 'liquid' });
  assert.equal(P.liquidity({ gggVolumeDivine: 12 }).factor, 0.95);
  assert.equal(P.liquidity({ gggVolumeDivine: 3 }).factor, 0.85);
  assert.equal(P.liquidity({ gggVolumeDivine: 0.5 }).label, 'illiquid');
  assert.equal(P.liquidity({}).label, 'unknown');
  const cache = P.buildCache({ league: 'L', catalog: [{ name: 'Regal Orb', category: 'currency' }], ggg: P.gggPrices([['Metadata/Items/Currency/CurrencyAddModToRare', P.DIVINE_ID, 4000, 10, 1], ['R', P.DIVINE_ID, 1000, 20, 1]]), gggNames: { R: 'Regal Orb' } });
  assert.equal(cache.items['Regal Orb'].price.liquidity.label, 'ok');
});

test('95% CI: t-distribution, n<2 has no interval', () => {
  const c = E.ci95([1, 2, 3, 4, 5]);
  close(c.mean, 3);
  close(c.sd, Math.sqrt(2.5));
  close(c.high - c.mean, 2.776 * Math.sqrt(2.5) / Math.sqrt(5));
  assert.equal(E.ci95([4]).low, null);
  assert.equal(E.ci95([]).n, 0);
});

test('strategy comparison groups maps by tablet content and flags clear losers only when CIs separate', () => {
  const mk = (content, values) => values.map((v, i) => map(content + i, 0, 10, { x: ex(v * 400, 1) }, { tabletSnapshot: [{ name: content, contentType: content, maxUses: 10 }] }));
  const sessions = [
    { id: 's1', maps: [...mk('Breach', [2, 2.2, 1.8, 2.1, 1.9, 2, 2.05, 1.95, 2.1, 1.9]), ...mk('Ritual', [0.5, 0.6, 0.4, 0.55, 0.45, 0.5, 0.52, 0.48, 0.5, 0.5])] },
    { id: 's2', maps: mk('Delirium', [5, 0.2]) },
  ];
  const rows = E.compareStrategies(sessions);
  assert.equal(rows[0].strategy, 'Delirium');
  assert.equal(rows[0].enoughData, false);
  const breach = rows.find(r => r.strategy === 'Breach'), ritual = rows.find(r => r.strategy === 'Ritual');
  close(breach.perMap.mean, 2);
  close(breach.perHour.mean, 12);
  // Delirium has the highest mean but only 2 maps: the reference is Breach (10 maps)
  assert.equal(ritual.distinctFromBest, true);
  assert.equal(rows[0].distinctFromBest, false); // huge CI overlaps Breach
  const close2 = E.compareStrategies([{ id: 'x', maps: [...mk('A', [1, 1.2, 0.8, 1, 1.1, 0.9, 1, 1, 1.05, 0.95]), ...mk('B', [0.98, 1.1, 0.9, 1, 1, 0.95, 1.02, 1, 1, 0.97])] }]);
  assert.equal(close2[1].distinctFromBest, false);
  assert.equal(E.strategyOf({ tabletSnapshot: [] }), 'No tablet');
});

test('TSV: session with economics fills G, H (sales), I (unsold) and J (deaths) automatically', () => {
  const s = {
    id: 'abcdef12-x', status: 'done', startedAt: at(0), endedAt: at(60),
    economics: { waystoneCostDivine: 0.1 },
    maps: [map('a', 0, 20, { x: ex(400, 1) }, { deaths: 2, failed: true })],
    sales: [{ name: 'Exalted Orb', qty: 200, divine: 0.6 }],
  };
  const row = T.sessionRow(s, { prices: { items: { 'Breach Tablet': { divine: 1 } } }, timeZone: 'UTC' });
  assert.equal(row.length, 11);
  assert.equal(row[6], '0.2');
  assert.equal(row[7], '0.6');
  assert.equal(row[8], '0.5');
  assert.equal(row[9], '2');
  assert.match(row[10], /1 failed map/);
  assert.match(row[10], /H = actual sales/);
  // manual values in the dialog still win
  const manual = T.sessionRow(s, { inputCostDivine: 1, deaths: 0, timeZone: 'UTC' });
  assert.equal(manual[6], '1');
  assert.equal(manual[9], '0');
});

test('TSV: Price History rows are exactly A-F with UTC time and per-source prices', () => {
  const cache = { leagueName: 'Forbidden Rites', fetchedAt: '2026-12-03T01:13:20Z', items: { 'Chaos Orb': { price: { sources: { ninja: 0.07879, scout: 0.07407, ggg: 0.07396 } } }, X: { price: { sources: { ninja: null, scout: 1, ggg: null } } } } };
  const rows = T.priceHistoryRows(cache, ['Chaos Orb', 'Missing', 'X']);
  assert.deepEqual(rows[0], ['2026-12-03 1:13', 'Forbidden Rites', 'Chaos Orb', '0.07879', '0.07407', '0.07396']);
  assert.deepEqual(rows[1], ['2026-12-03 1:13', 'Forbidden Rites', 'X', '', '1', '']);
  assert.equal(rows.length, 2);
  assert.equal(T.priceTSV(rows).split('\n')[0].split('\t').length, 6);
  assert.throws(() => T.priceTSV([['a']]), /6 cells/);
});

test('Sheet sync: URL allowlist, strict payload, error handling', async () => {
  const good = 'https://script.google.com/macros/s/AKfycbx' + 'a'.repeat(40) + '/exec';
  assert.equal(Sheet.validUrl(good), true);
  for (const bad of ['http://script.google.com/macros/s/' + 'a'.repeat(30) + '/exec', 'https://evil.example/macros/s/' + 'a'.repeat(30) + '/exec', good + '?x=1', '']) assert.equal(Sheet.validUrl(bad), false, bad);
  assert.throws(() => Sheet.payload('farming-log', [['a']]), /11/);
  assert.throws(() => Sheet.payload('nope', [[]]), /Unknown/);
  assert.throws(() => Sheet.payload('price-history', [[1, 2, 3, 4, 5, {}]]), /ไม่ถูกต้อง/);
  const body = Sheet.payload('price-history', [['t', 'L', 'Chaos Orb', '0.07', '', '0.07']], 'id1');
  let seen;
  const fake = async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ ok: true, appended: 1, sheet: 'Price History', row: 5 }) }; };
  const r = await Sheet.send(good, body, fake);
  assert.equal(r.appended, 1);
  assert.equal(seen.init.headers['Content-Type'], 'text/plain;charset=utf-8'); // simple request: no CORS preflight
  assert.equal(seen.init.credentials, 'omit');
  await assert.rejects(Sheet.send(good, body, async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error: 'rate limit' }) })), /rate limit/);
  await assert.rejects(Sheet.send('https://x.example', body, fake), /URL/);
});

test('session store: pause/resume, map meta, economics and sales persist in the same keys', () => {
  const storage = new MemoryStorage();
  let n = 0;
  const ctx = { localStorage: storage, crypto: { randomUUID: () => 'id-' + (++n) }, Date, JSON, Number, Math, Error, Object, Array, String, Set, URL, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../lib/session-economics.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../session-store.js'), 'utf8'), ctx);
  const S = ctx.FarmSession;
  const m = S.startMap({ text: 'Waystone (Tier 15)\nWaystones', tier: 15, tablets: [] });
  S.pauseMap(m.id); S.pauseMap(m.id); // second pause is a no-op
  assert.equal(S.get().maps[0].pauses.length, 1);
  S.resumeMap(m.id);
  S.pauseMap(m.id);
  S.setMapMeta(m.id, { deaths: '3', failed: true });
  S.setMapMeta(m.id, { deaths: 'abc' }); // invalid: keeps 3
  const done = S.finishMap(m.id, {}, null);
  const fm = done.maps[0];
  assert.equal(fm.deaths, 3);
  assert.equal(fm.failed, true);
  assert.ok(fm.pauses.every(p => p.resumedAt), 'finish closes the open pause');
  assert.ok(Number.isFinite(fm.activeMs));
  const ended = S.end();
  S.setEconomics(ended.id, { waystoneCostDivine: '0.05' });
  S.addSale(ended.id, { name: 'Exalted Orb', qty: 10, divine: 0.02 });
  assert.throws(() => S.addSale(ended.id, { name: 'X', qty: 0, divine: 1 }), /จำนวน/);
  const hist = JSON.parse(storage.getItem('exile-farm-session-history-v1'))[0];
  assert.equal(hist.economics.waystoneCostDivine, 0.05);
  assert.equal(hist.sales.length, 1);
  assert.deepEqual(JSON.parse(storage.getItem('exile-farm-session-v2')).sales, hist.sales);
  S.removeSale(ended.id, hist.sales[0].id);
  assert.equal(JSON.parse(storage.getItem('exile-farm-session-history-v1'))[0].sales.length, 0);
});
