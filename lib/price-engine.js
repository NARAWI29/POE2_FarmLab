// Multi-source price engine (pure functions, no DOM / network).
// Used by the browser (globalThis.PriceEngine) and by Node tests (module.exports).
//
// Rules (agreed with the user):
//  1. Currency that trades on the official GGG Currency Exchange -> GGG price is primary.
//     Compare with poe.ninja and POE2 Scout: every comparator within TOLERANCE (10%) -> "ok",
//     otherwise keep GGG and raise a warning.
//  2. Items not on the exchange (uniques, ...) -> median of poe.ninja and POE2 Scout.
//  3. Every price carries its sources, fetch time and spread.
(function (root) {
  'use strict';

  const DIVINE_ID = 'Metadata/Items/Currency/CurrencyModValues';
  const EXALTED_ID = 'Metadata/Items/Currency/CurrencyAddModToRare';
  const CHAOS_ID = 'Metadata/Items/Currency/CurrencyRerollRare';
  const TOLERANCE = 0.10;
  // Below this much Divine-equivalent volume in the aggregation window, GGG is treated as
  // too thin to be primary (it is still shown as a comparator).
  const MIN_GGG_DIVINE_VOLUME = 2;
  // When the Divine route and the Exalted route disagree by more than this factor, the
  // thinner route is discarded instead of averaged (hourly markets get manipulated).
  const ROUTE_CONFLICT_FACTOR = 2;
  const EPS = 1e-9; // so that exactly 10% counts as within tolerance despite float error

  const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;

  function median(values) {
    const list = values.filter(positive).sort((a, b) => a - b);
    if (!list.length) return null;
    const mid = Math.floor(list.length / 2);
    return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
  }

  /** (max - min) / reference, or null with fewer than two prices. */
  function spread(values, reference) {
    const list = values.filter(positive);
    if (list.length < 2) return null;
    const ref = positive(reference) ? reference : median(list);
    return (Math.max(...list) - Math.min(...list)) / ref;
  }

  /**
   * Convert aggregated exchange pairs ([a, b, volA, volB, activeHours]) to Divine prices.
   * Price of X via the Divine market = Divine traded / X traded (volume-weighted average rate).
   */
  function gggPrices(pairs, options = {}) {
    const divineId = options.divineId || DIVINE_ID;
    const exaltedId = options.exaltedId || EXALTED_ID;
    const minVolume = options.minDivineVolume ?? MIN_GGG_DIVINE_VOLUME;
    const markets = new Map();
    for (const [a, b, va, vb, hours] of pairs || []) {
      if (!(va > 0 && vb > 0)) continue;
      for (const [self, other, vs, vo] of [[a, b, va, vb], [b, a, vb, va]]) {
        if (!markets.has(self)) markets.set(self, new Map());
        markets.get(self).set(other, { self: vs, other: vo, hours: hours || 0 });
      }
    }
    const exDiv = markets.get(exaltedId)?.get(divineId);
    const exaltedPerDivine = exDiv ? exDiv.self / exDiv.other : null;
    const items = {};
    items[divineId] = { divine: 1, volumeDivine: Infinity, routes: [{ via: 'self', divine: 1, weight: Infinity }], lowVolume: false };
    for (const [id, others] of markets) {
      if (id === divineId) continue;
      const routes = [];
      const viaDiv = others.get(divineId);
      if (viaDiv) routes.push({ via: 'divine', divine: viaDiv.other / viaDiv.self, weight: viaDiv.other, hours: viaDiv.hours });
      const viaEx = id === exaltedId ? null : others.get(exaltedId);
      if (viaEx && positive(exaltedPerDivine)) {
        routes.push({ via: 'exalted', divine: viaEx.other / viaEx.self / exaltedPerDivine, weight: viaEx.other / exaltedPerDivine, hours: viaEx.hours });
      }
      if (!routes.length) continue;
      let used = routes, conflict = false;
      if (routes.length === 2) {
        const [r1, r2] = routes;
        if (Math.max(r1.divine, r2.divine) / Math.min(r1.divine, r2.divine) > ROUTE_CONFLICT_FACTOR) {
          used = [r1.weight >= r2.weight ? r1 : r2];
          conflict = true;
        }
      }
      const weight = used.reduce((s, r) => s + r.weight, 0);
      const divine = used.reduce((s, r) => s + r.divine * r.weight, 0) / weight;
      items[id] = { divine, volumeDivine: weight, routes, routeConflict: conflict, lowVolume: weight < minVolume };
    }
    return { exaltedPerDivine, items };
  }

  /**
   * Decide one price from up to three sources. Each source is a Divine number or null.
   * `gggLowVolume` demotes GGG to comparator-only.
   */
  function reconcile({ ggg = null, ninja = null, scout = null, gggLowVolume = false } = {}, tolerance = TOLERANCE) {
    const sources = { ggg: positive(ggg) ? ggg : null, ninja: positive(ninja) ? ninja : null, scout: positive(scout) ? scout : null };
    const all = Object.values(sources).filter(positive);
    const result = { divine: null, source: null, status: 'no-price', spread: null, deviations: {}, sources, warnings: [] };
    if (!all.length) return result;

    if (sources.ggg && !gggLowVolume) {
      result.divine = sources.ggg;
      result.source = 'ggg';
      const comparators = ['ninja', 'scout'].filter(k => sources[k]);
      for (const k of comparators) result.deviations[k] = (sources[k] - sources.ggg) / sources.ggg;
      const off = comparators.filter(k => Math.abs(result.deviations[k]) > tolerance + EPS);
      result.status = !comparators.length ? 'ggg-only' : off.length ? 'warn' : 'ok';
      for (const k of off) result.warnings.push(`${k} ต่างจาก GGG ${(result.deviations[k] * 100).toFixed(0)}%`);
    } else {
      const third = [sources.ninja, sources.scout].filter(positive);
      if (third.length === 2) {
        result.divine = median(third);
        result.source = 'median(ninja,scout)';
        const gap = spread(third, result.divine);
        result.status = gap > tolerance + EPS ? 'warn' : 'ok';
        if (gap > tolerance + EPS) result.warnings.push(`ninja กับ scout ต่างกัน ${(gap * 100).toFixed(0)}%`);
      } else if (third.length === 1) {
        result.divine = third[0];
        result.source = sources.ninja ? 'ninja' : 'scout';
        result.status = 'single-source';
        result.warnings.push('มีแหล่งราคาเดียว');
      } else {
        // Only a thin GGG market is left: use it, but flag it.
        result.divine = sources.ggg;
        result.source = 'ggg';
        result.status = 'single-source';
      }
      if (sources.ggg && gggLowVolume) result.warnings.push('GGG exchange volume ต่ำ ใช้เป็นตัวเทียบเท่านั้น');
    }
    result.spread = spread(all, result.divine);
    return result;
  }

  const NINJA_TYPE_CATEGORY = {
    Currency: 'currency', Fragments: 'fragments', Abyss: 'abyss', UncutGems: 'uncutgems',
    LineageSupportGems: 'lineagesupportgems', Essences: 'essences', SoulCores: 'vaal', Idols: 'idol',
    Runes: 'runes', Ritual: 'ritual', Expedition: 'expedition', Delirium: 'delirium', Breach: 'breach', Verisium: 'verisium',
  };
  const CATEGORY_NINJA_TYPE = Object.fromEntries(Object.entries(NINJA_TYPE_CATEGORY).map(([t, c]) => [c, t]));
  const SCOUT_UNIQUE_NINJA_TYPE = { accessory: 'UniqueAccessories', armour: 'UniqueArmours', weapon: 'UniqueWeapons', jewel: 'UniqueJewels', flask: 'UniqueFlasks', map: 'UniqueTablets' };

  /** For uniques with several ninja lines (variants, corrupted), prefer non-corrupted with most listings. */
  function pickNinjaUnique(rows, name) {
    const list = (rows || []).filter(r => r.name === name && positive(r.divine));
    if (!list.length) return null;
    list.sort((a, b) => (a.corrupted - b.corrupted) || (b.listings - a.listings));
    return list[0];
  }

  /**
   * Build the price cache object stored in localStorage key exile-farm-price-cache-v1.
   * The shape is a strict superset of the v1 cache written by the old app:
   *   {provider, league, leagueName, fetchedAt, items:{[name]:{name,category,exalted,divine,kind,quantity,chaos}}, rates}
   * New fields: schema, sources, warnings, items[].price (reconcile result).
   *
   * input = {
   *   league, fetchedAt,
   *   catalog: [{name, category, kind, quantity?, metaId?}],   // what to price (from scout + ninja + config)
   *   ggg: {fetchedAt, hours, exaltedPerDivine, items:{metaId:{divine, lowVolume, volumeDivine}}} | null,
   *   gggNames: {metaId: name},                                  // official names for GGG ids
   *   ninja: {fetchedAt, prices:{name: divine}} | null,
   *   scout: {fetchedAt, prices:{name: divine}, exaltedPerDivine} | null,
   *   tolerance
   * }
   */
  /**
   * Liquidity haircut for selling at the quoted price, from GGG exchange volume
   * (Divine-equivalent traded over the aggregation window). No volume (uniques, unlisted) = unknown.
   */
  function liquidity(price) {
    const v = price?.gggVolumeDivine;
    if (Number.isFinite(v)) {
      if (v >= 50) return { factor: 1, label: 'liquid' };
      if (v >= 10) return { factor: 0.95, label: 'ok' };
      if (v >= 2) return { factor: 0.85, label: 'thin' };
      return { factor: 0.7, label: 'illiquid' };
    }
    return { factor: 0.85, label: 'unknown' };
  }

  function buildCache(input) {
    const tolerance = input.tolerance ?? TOLERANCE;
    const gggByName = {};
    if (input.ggg) {
      for (const [id, row] of Object.entries(input.ggg.items || {})) {
        const name = input.gggNames?.[id];
        if (name) gggByName[name] = row;
      }
    }
    const ninjaPrices = input.ninja?.prices || {};
    const scoutPrices = input.scout?.prices || {};

    const exaltedDecision = reconcile({
      ggg: positive(input.ggg?.exaltedPerDivine) ? 1 / input.ggg.exaltedPerDivine : null,
      ninja: ninjaPrices['Exalted Orb'] ?? null,
      scout: positive(input.scout?.exaltedPerDivine) ? 1 / input.scout.exaltedPerDivine : scoutPrices['Exalted Orb'] ?? null,
    }, tolerance);
    const exaltedPerDivine = positive(exaltedDecision.divine) ? 1 / exaltedDecision.divine : null;

    const items = {};
    const warnings = [];
    for (const entry of input.catalog || []) {
      if (!entry?.name || items[entry.name]) continue;
      const g = entry.kind === 'unique' ? null : gggByName[entry.name];
      const decision = reconcile({
        ggg: g?.divine ?? null,
        gggLowVolume: Boolean(g?.lowVolume),
        ninja: ninjaPrices[entry.name] ?? null,
        scout: scoutPrices[entry.name] ?? null,
      }, tolerance);
      if (!positive(decision.divine)) continue;
      items[entry.name] = {
        name: entry.name,
        category: entry.category,
        kind: entry.kind || 'currency',
        quantity: Number(entry.quantity) || 0,
        divine: decision.divine,
        exalted: positive(exaltedPerDivine) ? decision.divine * exaltedPerDivine : null,
        price: {
          source: decision.source,
          status: decision.status,
          spread: decision.spread,
          deviations: decision.deviations,
          sources: decision.sources,
          gggVolumeDivine: g ? (Number.isFinite(g.volumeDivine) ? g.volumeDivine : null) : null,
          warnings: decision.warnings,
        },
      };
      items[entry.name].price.liquidity = liquidity(items[entry.name].price);
      if (decision.status === 'warn') warnings.push(`${entry.name}: ${decision.warnings.join(', ')}`);
    }

    const chaos = items['Chaos Orb']?.divine;
    const chaosPerDivine = positive(chaos) ? 1 / chaos : null;
    if (chaosPerDivine) for (const item of Object.values(items)) item.chaos = item.divine * chaosPerDivine;
    if (exaltedDecision.status === 'warn') warnings.unshift('อัตรา Exalted/Divine: ' + exaltedDecision.warnings.join(', '));

    const used = [input.ggg && 'GGG Exchange', input.ninja && 'poe.ninja', input.scout && 'POE2 Scout'].filter(Boolean);
    return {
      schema: 2,
      provider: used.join(' + ') || 'none',
      league: input.league,
      leagueName: input.league,
      fetchedAt: input.fetchedAt || new Date().toISOString(),
      rates: { exaltedPerDivine, chaosPerDivine, exaltedSource: exaltedDecision },
      sources: {
        ggg: input.ggg ? { fetchedAt: input.ggg.fetchedAt, hours: input.ggg.hours || [] } : null,
        ninja: input.ninja ? { fetchedAt: input.ninja.fetchedAt } : null,
        scout: input.scout ? { fetchedAt: input.scout.fetchedAt } : null,
      },
      tolerance,
      warnings,
      items,
    };
  }

  /**
   * Names for GGG Metadata ids. Official game files (repoe-fork, data/exchange-items.json) win;
   * POE2 Scout's BaseItemTypeId fills ids the pipeline has not seen yet (e.g. new 1.0 currency
   * on launch day, before `npm run data:update` ran). Returns {names, filled:[ids from scout]}.
   */
  function mergeNames(official, scout) {
    const names = { ...(official || {}) };
    const filled = [];
    for (const [id, name] of Object.entries(scout || {})) {
      if (!names[id] && typeof name === 'string' && name) { names[id] = name; filled.push(id); }
    }
    return { names, filled };
  }

  const api = {
    DIVINE_ID, EXALTED_ID, CHAOS_ID, TOLERANCE, MIN_GGG_DIVINE_VOLUME, ROUTE_CONFLICT_FACTOR,
    NINJA_TYPE_CATEGORY, CATEGORY_NINJA_TYPE, SCOUT_UNIQUE_NINJA_TYPE,
    median, spread, gggPrices, reconcile, pickNinjaUnique, buildCache, mergeNames, liquidity,
  };
  root.PriceEngine = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
