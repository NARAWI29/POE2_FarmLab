// Merges the generated content data (data/content-items.generated.json, data/tablet-stats.generated.json)
// with the hand-written contentDrops.json into the config shape existing consumers read
// (contentTypes / extraItems / uniqueItems / tabletItems). contentDrops.json entries win (manual override).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ExileContentData = factory();
})(globalThis, function () {
  'use strict';
  const usesFromImplicit = lines => {
    for (const l of lines || []) { const m = /(\d+)\s+uses?\s+remaining/i.exec(l); if (m) return Number(m[1]); }
    return null;
  };

  function tabletItemsFrom(generated, tabletStats) {
    const out = [];
    const baseUses = Object.fromEntries((tabletStats?.bases || []).map(b => [b.name, b.uses]));
    for (const u of tabletStats?.uniqueTablets || []) {
      const it = generated?.items?.[u.name];
      const base = it?.baseType || u.base;
      out.push({ type: u.name, name: base ? u.name + ' ' + base : u.name, scoutCategory: it?.scoutCategory || 'map',
        usesPerTablet: usesFromImplicit(u.implicit) ?? baseUses[u.base] ?? 10, content: u.content, source: u.source });
    }
    return out;
  }

  /** manual = contentDrops.json, generated = content-items.generated.json, tabletStats = tablet-stats.generated.json */
  function merge(manual, generated, tabletStats) {
    const cfg = { ...(manual || {}) };
    cfg.contentTypes = { ...(manual?.contentTypes || {}) };
    const extra = {}, uniques = {}, confidence = {};
    for (const [content, c] of Object.entries(generated?.contents || {})) {
      if (!cfg.contentTypes[content]) cfg.contentTypes[content] = [];
      for (const name of c.items || []) {
        const it = generated.items?.[name];
        if (!it?.scoutCategory || it.scoutCategory === 'map') continue; // untradable, or a tablet (tabletItems)
        const src = (it.dropSources || []).find(d => d.content === content);
        const level = src?.confidence || 'medium';
        (confidence[content] ||= {})[name] = level;
        const row = { name, type: it.kind === 'unique' ? 'unique' : 'exchange', scoutCategory: it.scoutCategory, confidence: level };
        if (row.type === 'unique') (uniques[content] ||= []).push(row); else (extra[content] ||= []).push(row);
      }
    }
    const byName = (gen, man) => {
      const out = {};
      for (const k of new Set([...Object.keys(gen), ...Object.keys(man || {})])) {
        const m = new Map((gen[k] || []).map(e => [e.name, e]));
        for (const e of (man || {})[k] || []) m.set(e.name, { ...m.get(e.name), ...e });
        out[k] = [...m.values()];
      }
      return out;
    };
    cfg.extraItems = byName(extra, manual?.extraItems);
    cfg.uniqueItems = byName(uniques, manual?.uniqueItems);
    const tablets = new Map(tabletItemsFrom(generated, tabletStats).map(t => [t.type, t]));
    for (const t of manual?.tabletItems || []) tablets.set(t.type, { ...tablets.get(t.type), ...t });
    cfg.tabletItems = [...tablets.values()];
    cfg.confidence = confidence;
    cfg.generatedVersion = generated?.gameVersion || null;
    return cfg;
  }

  const isUnconfirmed = (cfg, content, name) => cfg?.confidence?.[content]?.[name] === 'medium';

  /**
   * Browser loader (one fetch per page). contentDrops.json is required; the generated files are optional:
   * if they are missing the site keeps working from contentDrops.json alone, like before.
   */
  let promise = null;
  function load(fetchImpl = globalThis.fetch) {
    if (promise) return promise;
    const get = (url, optional) => fetchImpl(url, { headers: { Accept: 'application/json' } })
      .then(r => { if (!r.ok) throw new Error(url + ' unavailable (HTTP ' + r.status + ')'); return r.json(); })
      .catch(e => { if (optional) return null; throw e; });
    promise = Promise.all([
      get('contentDrops.json'),
      get('data/content-items.generated.json', true),
      globalThis.TABLET_STATS ? Promise.resolve(globalThis.TABLET_STATS) : get('data/tablet-stats.generated.json', true),
    ]).then(([manual, generated, tablets]) => merge(manual, generated, tablets))
      .catch(e => { promise = null; throw e; });
    return promise;
  }
  const reset = () => { promise = null; };
  return { merge, usesFromImplicit, tabletItemsFrom, isUnconfirmed, load, reset };
});
