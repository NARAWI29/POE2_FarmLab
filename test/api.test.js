'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const scout = require('../api/poe2scout.js');
const leagues = require('../api/leagues.js');
const ex = require('../api/_lib/exchange.js');
const ninja = require('../api/ninja.js');

test('poe2scout allowlist: same paths the live app uses (no leading slash)', () => {
  assert.equal(scout.resolve({ path: 'Realms' }).url, 'https://api.poe2scout.com/Realms');
  assert.equal(scout.resolve({ path: 'poe2/Leagues' }).url, 'https://api.poe2scout.com/poe2/Leagues');
  const r = scout.resolve({ path: 'poe2/Leagues/Forbidden%20Rites/Currencies/ByCategory', category: 'ritual', page: '2', perPage: '100', referenceCurrency: 'divine', search: '' });
  assert.equal(r.url, 'https://api.poe2scout.com/poe2/Leagues/Forbidden%20Rites/Currencies/ByCategory?category=ritual&page=2&perPage=100&referenceCurrency=divine');
  const u = scout.resolve({ path: 'poe2/Leagues/Forbidden%20Rites/Uniques/ByCategory', category: 'accessory', search: "Kulemak's Invitation" });
  assert.match(u.url, /search=Kulemak%27s\+Invitation/);
});

test('poe2scout allowlist rejects everything else', () => {
  for (const path of ['/poe2/Leagues', 'Leagues', '../admin', 'poe2/Leagues/x/../../secret', 'poe2/Leagues/a%2Fb/Currencies/ByCategory', 'https://evil.example/', 'poe2/Items']) {
    assert.equal(scout.resolve({ path }), null, path);
  }
  assert.deepEqual(scout.resolve({ path: 'poe2/Leagues/X/Currencies/ByCategory', perPage: '9999' }), { invalidParam: 'perPage' });
  assert.deepEqual(scout.resolve({ path: 'poe2/Leagues/X/Currencies/ByCategory', category: 'a&b' }), { invalidParam: 'category' });
  assert.equal(scout.resolve({}), null);
});

test('league filter: trade softcore only', () => {
  const t = leagues.isTradeSoftcore;
  assert.equal(t('Forbidden Rites'), true);
  assert.equal(t('Conquerors of Wraeclast'), true);
  for (const bad of ['Standard', 'Hardcore', 'HC Forbidden Rites', 'SSF Conquerors of Wraeclast', 'HC SSF X', 'THC IV Forbidden Rites (PL86433)', 'Ruthless X']) assert.equal(t(bad), false, bad);
});

test('league pick: official list ranked by exchange activity, scout fallback', () => {
  const official = [{ id: 'Forbidden Rites' }, { id: 'HC Forbidden Rites' }, { id: 'Runes of Aldur' }, { id: 'Standard' }];
  const p = leagues.pickLeague({ official, activity: { 'Runes of Aldur': 363, 'Forbidden Rites': 1042, Standard: 221 } });
  assert.equal(p.league, 'Forbidden Rites');
  assert.deepEqual(p.candidates, ['Forbidden Rites', 'Runes of Aldur']);
  // Launch day: new league is official but has no exchange history yet -> still first in official order.
  const launch = leagues.pickLeague({ official: [{ id: 'Conquerors of Wraeclast' }, { id: 'Standard' }], activity: { Standard: 10 } });
  assert.equal(launch.league, 'Conquerors of Wraeclast');
  // trade2 blocked (403 on Vercel): rank leagues straight from the official exchange snapshot.
  const viaExchange = leagues.pickLeague({ official: [], activity: { Standard: 221, 'Runes of Aldur': 363, 'HC Forbidden Rites': 32, 'Forbidden Rites': 1042, 'THC IV Forbidden Rites (PL86433)': 2 }, scoutCurrent: 'Forbidden Rites' });
  assert.deepEqual(viaExchange, { league: 'Forbidden Rites', method: 'ggg-exchange-activity', candidates: ['Forbidden Rites', 'Runes of Aldur'] });
  assert.equal(leagues.pickLeague({ official: [], scoutCurrent: 'X League' }).method, 'poe2scout-fallback');
  assert.equal(leagues.pickLeague({ official: [] }).league, null);
});

test('exchange aggregation: sums one league over hours, ignores empty markets', () => {
  const D = 'D', E = 'E', R = 'R';
  const hour = (vE, vD, vR) => ({ markets: [
    { league: 'L', market_pair: [E, D], volume_traded: { [E]: vE, [D]: vD } },
    { league: 'L', market_pair: [R, D], volume_traded: { [R]: vR, [D]: vR ? 1 : 0 } },
    { league: 'Other', market_pair: [E, D], volume_traded: { [E]: 999, [D]: 1 } },
  ] });
  const rows = ex.aggregate([hour(400, 1, 100), hour(800, 2, 0)], 'L');
  assert.deepEqual(rows.find(r => r[0] === E), [E, D, 1200, 3, 2]);
  assert.deepEqual(rows.find(r => r[0] === R), [R, D, 100, 1, 1]);
  assert.deepEqual(ex.leagueActivity(hour(1, 1, 0)), { L: 1, Other: 1 });
});

test('ninja reducers keep Divine values and names', () => {
  const exchange = ninja.reduceExchange({ core: { primary: 'divine' }, items: [{ id: 'regal', name: 'Regal Orb' }], lines: [{ id: 'regal', primaryValue: 0.0077, volumePrimaryValue: 9 }, { id: 'zero', primaryValue: 0 }] });
  assert.deepEqual(exchange, [{ id: 'regal', name: 'Regal Orb', divine: 0.0077, volumeDivine: 9 }]);
  assert.deepEqual(ninja.reduceExchange({ core: { primary: 'chaos' }, items: [], lines: [{ id: 'x', primaryValue: 5 }] }), []);
  const uniques = ninja.reduceUniques({ core: { primary: 'divine' }, lines: [{ name: 'Mageblood', baseType: 'Heavy Belt', primaryValue: 150, listingCount: 5238, corrupted: false }] });
  assert.equal(uniques[0].divine, 150);
});
