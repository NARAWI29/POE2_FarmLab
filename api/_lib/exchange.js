'use strict';
// GGG Currency Exchange (official): one immutable JSON file per hour, all leagues mixed.
// https://web.poecdn.com/api/currency-exchange/poe2/<unix timestamp of the hour>
const { fetchUpstream, UpstreamError } = require('./http');

const BASE = 'https://web.poecdn.com/api/currency-exchange/poe2/';
const HOUR = 3600;

async function fetchHour(ts) {
  const response = await fetchUpstream(BASE + ts, { timeoutMs: 8000 });
  if (response.status === 404) return null;
  if (!response.ok) throw new UpstreamError(`GGG exchange HTTP ${response.status}`, response.status);
  return response.json();
}

/** Find the most recent published hour, walking back at most `maxBack` hours. */
async function latestHour(nowSec = Math.floor(Date.now() / 1000), maxBack = 4) {
  const top = Math.floor(nowSec / HOUR) * HOUR;
  for (let k = 0; k <= maxBack; k++) {
    const ts = top - k * HOUR;
    const data = await fetchHour(ts);
    if (data) return { ts, data };
  }
  throw new UpstreamError('No recent GGG exchange snapshot', 404);
}

/** Count active markets per league in one hourly snapshot (used to detect the main league). */
function leagueActivity(snapshot) {
  const out = {};
  for (const market of snapshot?.markets || []) {
    const volume = Object.values(market.volume_traded || {}).reduce((a, v) => a + (Number(v) || 0), 0);
    if (volume > 0) out[market.league] = (out[market.league] || 0) + 1;
  }
  return out;
}

/**
 * Sum traded volumes per market over several hourly snapshots for one league.
 * Returns compact rows: [itemA, itemB, volumeA, volumeB, activeHours].
 */
function aggregate(snapshots, league) {
  const byMarket = new Map();
  for (const snapshot of snapshots) {
    for (const market of snapshot?.markets || []) {
      if (market.league !== league) continue;
      const [a, b] = market.market_pair || [];
      if (!a || !b) continue;
      const va = Number(market.volume_traded?.[a]) || 0;
      const vb = Number(market.volume_traded?.[b]) || 0;
      if (va <= 0 || vb <= 0) continue;
      const key = a + '|' + b;
      const row = byMarket.get(key) || [a, b, 0, 0, 0];
      row[2] += va;
      row[3] += vb;
      row[4] += 1;
      byMarket.set(key, row);
    }
  }
  return [...byMarket.values()];
}

module.exports = { BASE, HOUR, fetchHour, latestHour, leagueActivity, aggregate };
