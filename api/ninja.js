'use strict';
// GET /api/ninja?league=<name>&type=<allowlisted type>
// poe.ninja does not send CORS headers, so the browser cannot call it directly.
// Responses are reduced to {name, divine, ...} rows; all values are in Divine Orbs.
const { CACHE, fetchJson, send, sendError, queryOf, onlyGet, validLeague } = require('./_lib/http');

const BASE = 'https://poe.ninja/poe2/api/economy/';
const EXCHANGE_TYPES = new Set([
  'Currency', 'Fragments', 'Abyss', 'UncutGems', 'LineageSupportGems', 'Essences', 'SoulCores',
  'Idols', 'Runes', 'Ritual', 'Expedition', 'Delirium', 'Breach', 'Verisium',
]);
const UNIQUE_TYPES = new Set(['UniqueAccessories', 'UniqueArmours', 'UniqueWeapons', 'UniqueJewels', 'UniqueFlasks', 'UniqueTablets']);

function toDivine(core, value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return null;
  // Every overview observed so far uses divine as the primary unit. If ninja ever
  // switches, drop the value instead of guessing a conversion direction.
  return !core?.primary || core.primary === 'divine' ? v : null;
}

function reduceExchange(data) {
  const names = new Map((data.items || []).map(item => [item.id, item]));
  return (data.lines || []).map(line => {
    const item = names.get(line.id) || {};
    return { id: line.id, name: item.name || line.id, divine: toDivine(data.core, line.primaryValue), volumeDivine: Number(line.volumePrimaryValue) || 0 };
  }).filter(row => row.divine > 0);
}

function reduceUniques(data) {
  return (data.lines || []).map(line => ({
    name: line.name,
    baseType: line.baseType,
    divine: toDivine(data.core, line.primaryValue),
    listings: Number(line.listingCount) || 0,
    corrupted: Boolean(line.corrupted),
  })).filter(row => row.name && row.divine > 0);
}

module.exports = async function handler(req, res) {
  if (!onlyGet(req, res)) return;
  const { league, type } = queryOf(req);
  if (!validLeague(league)) return send(res, 400, { error: 'Invalid league' });
  const isExchange = EXCHANGE_TYPES.has(type), isUnique = UNIQUE_TYPES.has(type);
  if (!isExchange && !isUnique) return send(res, 400, { error: 'Unsupported poe.ninja type' });
  const url = BASE + (isExchange ? 'exchange/current/overview' : 'stash/current/item/overview') +
    '?league=' + encodeURIComponent(league) + '&type=' + encodeURIComponent(type);
  try {
    const data = await fetchJson(url);
    send(res, 200, {
      source: 'poe.ninja',
      league,
      type,
      fetchedAt: new Date().toISOString(),
      unit: 'divine',
      rates: data.core?.rates || {},
      items: isExchange ? reduceExchange(data) : reduceUniques(data),
    }, CACHE.short);
  } catch (error) {
    sendError(res, error);
  }
};
module.exports.reduceExchange = reduceExchange;
module.exports.reduceUniques = reduceUniques;
module.exports.EXCHANGE_TYPES = EXCHANGE_TYPES;
module.exports.UNIQUE_TYPES = UNIQUE_TYPES;
