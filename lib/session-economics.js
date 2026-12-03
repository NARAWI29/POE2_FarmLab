// Session economics: time (wall / in-map / paused / idle), input cost, actual sales,
// deaths and failed maps, Net / Div per hour / ROI and strategy comparison with 95% CIs.
// Pure functions over the stored session objects (exile-farm-session-v2 / -history-v1).
// All new session fields are optional, so sessions recorded before 2.1 still work:
//   map.pauses   [{at, resumedAt|null}]      map.deaths  integer   map.failed  boolean
//   session.economics {waystoneCostDivine, extraCostDivine}
//   session.sales [{id, name, qty, divine, at}]   divine = total received for that sale
(function (root) {
  'use strict';
  const DAY = 864e5;
  const t = iso => { const v = Date.parse(iso || ''); return Number.isFinite(v) ? v : null; };
  const pos = v => Number.isFinite(Number(v)) && Number(v) > 0;
  const nz = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

  // ---- time -------------------------------------------------------------
  function pausedMs(map, now = Date.now()) {
    let total = 0;
    for (const p of map?.pauses || []) {
      const a = t(p.at), b = p.resumedAt ? t(p.resumedAt) : (t(map.finishedAt) ?? now);
      if (a !== null && b !== null && b > a) total += b - a;
    }
    return total;
  }
  const isPaused = map => (map?.pauses || []).some(p => !p.resumedAt);

  function activeMs(map, now = Date.now()) {
    if (Number.isFinite(map?.activeMs)) return Math.max(0, map.activeMs);
    if (map?.finishedAt && Number.isFinite(map.durationMs)) return Math.max(0, map.durationMs - pausedMs(map, now));
    const a = t(map?.startedAt);
    if (a === null) return 0;
    const b = t(map.finishedAt) ?? now;
    return Math.max(0, b - a - pausedMs(map, now));
  }

  function sessionTimes(session, now = Date.now()) {
    const a = t(session?.startedAt);
    const b = t(session?.endedAt) ?? now;
    const wallMs = a === null ? 0 : Math.max(0, b - a);
    const maps = (session?.maps || []).filter(m => m.status === 'done');
    const inMapMs = maps.reduce((s, m) => s + activeMs(m, now), 0);
    const paused = maps.reduce((s, m) => s + pausedMs(m, now), 0);
    return { wallMs, inMapMs, pausedMs: paused, idleMs: Math.max(0, wallMs - inMapMs - paused) };
  }

  // ---- value of drops ---------------------------------------------------
  /** Divine value of one drop row, using the price snapshot of its map. */
  function rowDivine(row, map) {
    const qty = nz(row?.qty);
    if (!qty) return 0;
    if (row.priceDivine != null && Number.isFinite(Number(row.priceDivine)) && row.category === 'Currency' && row.priceUnit !== 'Chaos') return qty * Number(row.priceDivine);
    const epd = Number(map?.priceSnapshot?.exaltedPerDivine);
    return epd > 0 ? qty * nz(row.price) / epd : null;
  }

  /** Items dropped over the session: name -> {qty, divine (estimated, at drop time), unknown}. */
  function dropTotals(session) {
    const out = {};
    for (const m of (session?.maps || []).filter(x => x.status === 'done')) {
      for (const r of Object.values(m.drops || {})) {
        const name = String(r?.name || '').trim();
        const qty = nz(r?.qty);
        if (!name || qty <= 0) continue;
        const o = (out[name] ||= { name, qty: 0, divine: 0, unknown: 0 });
        const v = rowDivine(r, m);
        o.qty += qty;
        if (v === null) o.unknown += qty; else o.divine += v;
      }
    }
    return out;
  }

  // ---- cost -------------------------------------------------------------
  /** Input cost in Divine: waystone per map + tablet price / uses for each map + extra. */
  function inputCost(session, prices) {
    const econ = session?.economics || {};
    const maps = (session?.maps || []).filter(m => m.status === 'done');
    const waystone = nz(econ.waystoneCostDivine) * maps.length;
    let tablets = 0, unpriced = 0;
    const missing = new Set();
    for (const m of maps) {
      for (const tab of m.tabletSnapshot || []) {
        const uses = Math.max(1, nz(tab.maxUses) || 10);
        const each = pos(tab.priceDivine) ? Number(tab.priceDivine) : prices?.items?.[tab.name]?.divine;
        if (pos(each)) tablets += Number(each) / uses;
        else { unpriced++; missing.add(tab.name); }
      }
    }
    const extra = nz(econ.extraCostDivine);
    return {
      divine: waystone + tablets + extra,
      waystone, tablets, extra,
      complete: unpriced === 0,
      missing: [...missing],
      configured: Boolean(session?.economics),
    };
  }

  // Liquidity haircut lives in the price engine (also attached to every cached price).
  const liquidity = price => (root.PriceEngine || require('./price-engine.js')).liquidity(price);

  // ---- sales + metrics --------------------------------------------------
  function metrics(session, opts = {}) {
    const now = opts.now ?? Date.now();
    const times = sessionTimes(session, now);
    const drops = dropTotals(session);
    const cost = inputCost(session, opts.prices);
    const maps = (session?.maps || []).filter(m => m.status === 'done');
    const sold = {};
    let soldDivine = 0;
    for (const s of session?.sales || []) {
      if (!pos(s?.divine) || !pos(s?.qty)) continue;
      soldDivine += Number(s.divine);
      const o = (sold[s.name] ||= { qty: 0, divine: 0 });
      o.qty += Number(s.qty); o.divine += Number(s.divine);
    }
    let estimatedDivine = 0, unsoldDivine = 0, unsoldLiquid = 0, estimateOfSold = 0, unknownQty = 0;
    for (const d of Object.values(drops)) {
      estimatedDivine += d.divine;
      unknownQty += d.unknown;
      const known = d.qty - d.unknown;
      const unit = known > 0 ? d.divine / known : 0;
      const soldQty = Math.min(d.qty, sold[d.name]?.qty || 0);
      estimateOfSold += unit * Math.min(soldQty, known);
      const left = Math.max(0, known - soldQty);
      const value = unit * left;
      unsoldDivine += value;
      unsoldLiquid += value * liquidity(opts.prices?.items?.[d.name]?.price).factor;
    }
    const gross = soldDivine + unsoldDivine;
    const net = gross - cost.divine;
    const hours = times.wallMs / 36e5;
    const deathsKnown = maps.some(m => Number.isInteger(m.deaths));
    const divPerHour = hours > 0 ? net / hours : null;
    const baseline = pos(opts.baselineDivPerHour) ? Number(opts.baselineDivPerHour) : null;
    return {
      times,
      maps: maps.length,
      failedMaps: maps.filter(m => m.failed === true).length,
      deaths: deathsKnown ? maps.reduce((s, m) => s + nz(m.deaths), 0) : null,
      cost,
      estimatedDivine,
      soldDivine,
      unsoldDivine,
      unsoldLiquidDivine: unsoldLiquid,
      unknownQty,
      realization: estimateOfSold > 0 ? soldDivine / estimateOfSold : null,
      grossDivine: gross,
      netDivine: net,
      divPerHour,
      inMapDivPerHour: times.inMapMs > 0 ? net / (times.inMapMs / 36e5) : null,
      roi: cost.divine > 0 ? net / cost.divine : null,
      baseline,
      vsBaseline: baseline !== null && divPerHour !== null ? divPerHour - baseline : null,
      hasSales: soldDivine > 0,
    };
  }

  // ---- statistics -------------------------------------------------------
  // two-sided 95% Student-t critical values, df 1..30; beyond that ~1.96
  const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
    2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
  const tCrit = df => (df >= 1 && df <= 30 ? T95[df - 1] : df > 30 ? 1.96 + 2.4 / df : NaN);

  function ci95(values) {
    const xs = values.filter(Number.isFinite);
    const n = xs.length;
    if (!n) return { n: 0, mean: null, sd: null, low: null, high: null };
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    if (n < 2) return { n, mean, sd: null, low: null, high: null };
    const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1));
    const half = tCrit(n - 1) * sd / Math.sqrt(n);
    return { n, mean, sd, low: mean - half, high: mean + half };
  }

  const strategyOf = map => {
    const c = [...new Set((map.tabletSnapshot || []).map(x => x.contentType).filter(Boolean))].sort();
    return c.length ? c.join(' + ') : 'No tablet';
  };

  /**
   * Compare strategies over many sessions. Unit of observation = one finished map
   * (value in Divine and value per in-map hour). Failed maps count with their (usually low) value.
   */
  function compareStrategies(sessions, opts = {}) {
    const groups = {};
    for (const s of sessions || []) {
      for (const m of (s?.maps || []).filter(x => x.status === 'done')) {
        let value = 0, unknown = false;
        for (const r of Object.values(m.drops || {})) { const v = rowDivine(r, m); if (v === null) unknown = true; else value += v; }
        if (unknown && !value) continue;
        const key = strategyOf(m);
        const g = (groups[key] ||= { strategy: key, values: [], perHour: [], failed: 0, deaths: 0, sessions: new Set() });
        g.values.push(value);
        const ms = activeMs(m, opts.now);
        if (ms >= 60000) g.perHour.push(value / (ms / 36e5));
        if (m.failed === true) g.failed++;
        g.deaths += nz(m.deaths);
        g.sessions.add(s.id);
      }
    }
    const rows = Object.values(groups).map(g => ({
      strategy: g.strategy,
      maps: g.values.length,
      sessions: g.sessions.size,
      failed: g.failed,
      deaths: g.deaths,
      perMap: ci95(g.values),
      perHour: ci95(g.perHour),
    })).sort((a, b) => (b.perMap.mean ?? -Infinity) - (a.perMap.mean ?? -Infinity));
    // reference = best strategy with enough maps (>= 10); otherwise the best one that has an interval
    const best = rows.find(r => r.maps >= 10 && r.perMap.low !== null) || rows.find(r => r.perMap.low !== null);
    for (const r of rows) {
      r.enoughData = r.maps >= 10;
      r.distinctFromBest = best && r !== best && r.perMap.high !== null ? r.perMap.high < best.perMap.low : null;
    }
    return rows;
  }

  const api = { DAY, pausedMs, isPaused, activeMs, sessionTimes, rowDivine, dropTotals, inputCost, liquidity, metrics, ci95, tCrit, strategyOf, compareStrategies };
  root.ExileEcon = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
