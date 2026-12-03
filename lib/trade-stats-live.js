// Refresh TABLET_TRADE_STATS from the official trade2 stat list (/api/trade-stats).
// tablet-trade-stats.js stays as the offline fallback; live ids override it when the text matches.
(function (root) {
  'use strict';
  const KEY = 'exile-farm-trade-stats-live'; // sessionStorage only (not user data)

  /** Map catalog templates ("{value}% increased Pack Size in Map") to trade stat ids. */
  function match(templates, explicit, existing = {}) {
    const byText = new Map();
    for (const [id, text] of explicit) if (!byText.has(text)) byText.set(text, id);
    const out = {};
    for (const template of templates) {
      const exact = [template.replace('{value}', '#'), template.replace('{value}', '+#')].map(t => byText.get(t)).find(Boolean);
      // Loose "1 additional" -> "# additional" match only fills gaps; it never overrides a known id.
      const loose = existing[template] ? null : byText.get(template.replace(/\b1 additional\b/, '# additional'));
      if (exact || loose) out[template] = exact || loose;
    }
    return out;
  }

  function templates() {
    const C = root.TABLET_CATALOG;
    if (!C) return [];
    return [...new Set([...(C.common || []), ...Object.values(C.types || {}).flatMap(t => t.mods || [])].map(m => m.template))];
  }

  async function refresh() {
    const target = root.TABLET_TRADE_STATS;
    if (!target) return null;
    let data = null;
    try { data = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* ignore */ }
    if (!data?.explicit) {
      const response = await fetch('/api/trade-stats');
      if (!response.ok) {
        // Usually 403 from pathofexile.com to the Vercel function; use the pipeline output instead.
        const generated = await fetch('data/tablet-trade-stats.generated.json');
        if (!generated.ok) throw new Error('trade stats HTTP ' + response.status);
        const g = await generated.json();
        Object.assign(target.stats, g.stats);
        target.source = g.source + ' (pipeline, game data ' + (g.generatedFor || '') + ')';
        target.live = { fetchedAt: null, matched: Object.keys(g.stats).length, changed: [], via: 'data/tablet-trade-stats.generated.json' };
        return target.live;
      }
      data = await response.json();
      try { sessionStorage.setItem(KEY, JSON.stringify(data)); } catch { /* quota: fine */ }
    }
    const live = match(templates(), data.explicit, target.stats);
    const changed = Object.entries(live).filter(([t, id]) => target.stats[t] && target.stats[t] !== id).map(([t]) => t);
    Object.assign(target.stats, live);
    target.source = 'GGG trade2 data/stats (live ' + data.fetchedAt + ')';
    target.live = { fetchedAt: data.fetchedAt, matched: Object.keys(live).length, changed };
    return target.live;
  }

  root.TradeStatsLive = { match, refresh };
  if (typeof module === 'object' && module.exports) module.exports = root.TradeStatsLive;
  else if (root.document) refresh().catch(error => console.info('[trade stats] using static fallback:', error.message));
})(typeof globalThis !== 'undefined' ? globalThis : this);
