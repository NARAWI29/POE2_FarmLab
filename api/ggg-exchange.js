'use strict';
// GET /api/ggg-exchange?league=<name>&hours=<1-24>
// Aggregates the official hourly exchange snapshots for one league so the
// browser downloads a few KB instead of N x 1.3 MB.
const { CACHE, send, sendError, queryOf, onlyGet, validLeague } = require('./_lib/http');
const { HOUR, fetchHour, latestHour, leagueActivity, aggregate } = require('./_lib/exchange');

module.exports = async function handler(req, res) {
  if (!onlyGet(req, res)) return;
  const query = queryOf(req);
  const league = query.league;
  if (!validLeague(league)) return send(res, 400, { error: 'Invalid league' });
  const hours = Math.min(24, Math.max(1, Number.parseInt(query.hours, 10) || 6));
  try {
    const latest = await latestHour();
    const older = await Promise.all(
      Array.from({ length: hours - 1 }, (_, i) => fetchHour(latest.ts - (i + 1) * HOUR).catch(() => null)),
    );
    const snapshots = [latest.data, ...older.filter(Boolean)];
    const usedHours = [latest.ts, ...older.map((s, i) => (s ? latest.ts - (i + 1) * HOUR : null)).filter(Boolean)];
    send(res, 200, {
      source: 'GGG Currency Exchange',
      league,
      fetchedAt: new Date().toISOString(),
      latestHour: latest.ts,
      hours: usedHours,
      leagueActivity: leagueActivity(latest.data),
      pairs: aggregate(snapshots, league),
    }, CACHE.exchange);
  } catch (error) {
    sendError(res, error);
  }
};
