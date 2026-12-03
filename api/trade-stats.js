'use strict';
// GET /api/trade-stats
// Official trade2 stat ids (pathofexile.com, no CORS -> proxied). Returns only the
// explicit stat entries as [id, text] pairs; tablet-trade-stats.js stays as offline fallback.
const { CACHE, fetchJson, send, sendError, onlyGet } = require('./_lib/http');

const URL_STATS = 'https://www.pathofexile.com/api/trade2/data/stats';

function reduce(data) {
  const explicit = (data.result || []).find(group => group.id === 'explicit');
  return (explicit?.entries || []).map(entry => [entry.id, entry.text]);
}

module.exports = async function handler(req, res) {
  if (!onlyGet(req, res)) return;
  try {
    const data = await fetchJson(URL_STATS, { timeoutMs: 9000 });
    send(res, 200, { source: 'GGG trade2 data/stats', fetchedAt: new Date().toISOString(), explicit: reduce(data) }, CACHE.static);
  } catch (error) {
    sendError(res, error);
  }
};
module.exports.reduce = reduce;
