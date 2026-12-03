'use strict';
// GET /api/poe2scout?path=<allowlisted path>&<allowlisted params>
// Rewrite of the original (lost) proxy. Behaviour matches the live deployment:
//   - `path` has no leading slash, e.g. "Realms", "poe2/Leagues"
//   - unsupported paths -> 400 {"error":"Unsupported POE2 Scout path"}
const { CACHE, fetchJson, send, sendError, queryOf, onlyGet, validLeague } = require('./_lib/http');

const BASE = 'https://api.poe2scout.com/';

const ROUTES = [
  { re: /^Realms$/, cache: CACHE.leagues, params: [] },
  { re: /^poe2\/Leagues$/, cache: CACHE.leagues, params: [] },
  { re: /^poe2\/Leagues\/([^/]+)\/Items\/Categories$/, cache: CACHE.leagues, params: [] },
  {
    re: /^poe2\/Leagues\/([^/]+)\/(?:Currencies|Uniques)\/ByCategory$/,
    cache: CACHE.short,
    params: ['category', 'page', 'perPage', 'referenceCurrency', 'search'],
  },
];

const PARAM_RULES = {
  category: v => /^[a-z]{1,30}$/.test(v),
  page: v => /^\d{1,3}$/.test(v) && Number(v) >= 1,
  perPage: v => /^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 250,
  referenceCurrency: v => /^(divine|exalted|chaos)$/.test(v),
  search: v => v.length <= 120 && !/[\u0000-\u001f]/.test(v),
};

function resolve(query) {
  const path = typeof query.path === 'string' ? query.path : '';
  for (const route of ROUTES) {
    const match = path.match(route.re);
    if (!match) continue;
    if (match[1] !== undefined) {
      let league;
      try { league = decodeURIComponent(match[1]); } catch { return null; }
      if (!validLeague(league)) return null;
    }
    const params = new URLSearchParams();
    for (const name of route.params) {
      const value = query[name];
      if (value === undefined || value === '') continue;
      if (typeof value !== 'string' || !PARAM_RULES[name](value)) return { invalidParam: name };
      params.set(name, value);
    }
    const qs = params.toString();
    return { url: BASE + path + (qs ? '?' + qs : ''), cache: route.cache };
  }
  return null;
}

module.exports = async function handler(req, res) {
  if (!onlyGet(req, res)) return;
  const target = resolve(queryOf(req));
  if (!target) return send(res, 400, { error: 'Unsupported POE2 Scout path' });
  if (target.invalidParam) return send(res, 400, { error: 'Invalid parameter: ' + target.invalidParam });
  try {
    const data = await fetchJson(target.url);
    send(res, 200, data, target.cache);
  } catch (error) {
    sendError(res, error);
  }
};
module.exports.resolve = resolve;
