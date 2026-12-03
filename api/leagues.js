'use strict';
// GET /api/leagues
// Official league list first (pathofexile.com trade2 data, no CORS -> proxied),
// ranked by activity on the official currency exchange, with POE2 Scout as fallback.
const { CACHE, fetchJson, send, queryOf, onlyGet } = require('./_lib/http');
const { latestHour, leagueActivity } = require('./_lib/exchange');

const OFFICIAL = 'https://www.pathofexile.com/api/trade2/data/leagues';
const SCOUT = 'https://api.poe2scout.com/poe2/Leagues';

/** Trade softcore leagues only: no Standard, HC, SSF, Ruthless or private (PLxxxx) leagues. */
function isTradeSoftcore(name) {
  if (!name || name === 'Standard' || name === 'Hardcore') return false;
  if (/\b(HC|Hardcore|SSF|Solo Self-Found|Ruthless)\b/i.test(name)) return false;
  if (/\(PL\d+\)/.test(name)) return false;
  return true;
}

function pickLeague({ official = [], activity = {}, scoutCurrent = null }) {
  const byActivity = (a, b) => (activity[b] || 0) - (activity[a] || 0);
  const candidates = official.map(l => l.id).filter(isTradeSoftcore);
  const ranked = [...candidates].sort(byActivity);
  if (ranked.length) return { league: ranked[0], method: Object.keys(activity).length ? 'official+exchange-activity' : 'official-order', candidates: ranked };
  // pathofexile.com (trade2) answers 403 to Vercel's datacenter IPs. The GGG exchange snapshot
  // (web.poecdn.com) is also official and lists every league with trading activity.
  const fromExchange = Object.keys(activity).filter(isTradeSoftcore).sort(byActivity);
  if (fromExchange.length) {
    const list = scoutCurrent && isTradeSoftcore(scoutCurrent) && !fromExchange.includes(scoutCurrent) ? [...fromExchange, scoutCurrent] : fromExchange;
    return { league: list[0], method: 'ggg-exchange-activity', candidates: list };
  }
  if (scoutCurrent && isTradeSoftcore(scoutCurrent)) return { league: scoutCurrent, method: 'poe2scout-fallback', candidates: [scoutCurrent] };
  return { league: null, method: 'none', candidates: [] };
}

module.exports = async function handler(req, res) {
  if (!onlyGet(req, res)) return;
  queryOf(req);
  const errors = {};
  const [official, activity, scout] = await Promise.all([
    fetchJson(OFFICIAL).then(j => (j.result || []).filter(l => l.realm === 'poe2')).catch(e => { errors.official = e.message; return []; }),
    latestHour().then(h => leagueActivity(h.data)).catch(e => { errors.exchange = e.message; return {}; }),
    fetchJson(SCOUT).catch(e => { errors.poe2scout = e.message; return []; }),
  ]);
  const scoutCurrent = (Array.isArray(scout) ? scout : []).find(l => l.IsCurrent && isTradeSoftcore(l.Value))?.Value || null;
  const picked = pickLeague({ official, activity, scoutCurrent });
  const status = picked.league ? 200 : 502;
  send(res, status, {
    fetchedAt: new Date().toISOString(),
    recommended: picked.league,
    method: picked.method,
    candidates: picked.candidates,
    official: official.map(l => l.id),
    exchangeActivity: activity,
    scoutCurrent,
    errors,
    error: picked.league ? undefined : 'No trade league found',
  }, CACHE.leagues);
};
module.exports.isTradeSoftcore = isTradeSoftcore;
module.exports.pickLeague = pickLeague;
