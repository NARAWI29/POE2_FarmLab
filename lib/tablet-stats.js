// Adds tablet mods from the game files (data/tablet-stats.generated.js -> globalThis.TABLET_STATS) that the
// hand-checked tablet-catalog.js does not list yet. Additive only: catalog entries and its `excluded` list win,
// so a new patch shows up in the planner without anyone editing tablet-catalog.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.ExileTabletStats = factory(); if (root.TABLET_CATALOG && root.TABLET_STATS) root.ExileTabletStats.augment(root.TABLET_CATALOG, root.TABLET_STATS); }
})(globalThis, function () {
  'use strict';
  const norm = s => String(s || '').replace(/\([^)]*\)|[\d.]+/g, '#').replace(/[—–]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
  const RANGE = /\((-?[\d.]+)\s*[-—–]\s*(-?[\d.]+)\)/;

  /** Generated mod -> catalog mod shape ({id, scope, side, text, min, max, template, unit, note}). */
  function toCatalogMod(m, scope, side) {
    const r = RANGE.exec(m.text);
    const text = m.text.replace(/\((-?[\d.]+)\s*-\s*(-?[\d.]+)\)/g, '($1—$2)');
    return {
      id: 'gen-' + m.gameId, scope, side, text,
      min: r ? Number(r[1]) : null, max: r ? Number(r[2]) : null,
      template: r ? m.text.replace(RANGE, '{value}') : m.text,
      unit: r && m.text.slice(r.index + r[0].length).startsWith('%') ? '%' : '',
      note: 'จากไฟล์เกม ' + (root().TABLET_STATS?.gameVersion || '') + ' (ยังไม่อยู่ในรายการที่ตรวจด้วยมือ)', generated: true,
    };
  }
  const root = () => globalThis;

  function augment(catalog, stats) {
    if (!catalog || !stats?.mods) return { added: 0 };
    const excluded = (catalog.excluded || []).map(norm);
    const have = new Set([...(catalog.common || []), ...Object.values(catalog.types || {}).flatMap(t => t.mods || [])].map(m => norm(m.text)));
    const skip = m => have.has(norm(m.text)) || excluded.some(x => x.includes(norm(m.text)));
    let added = 0;
    const add = (list, mod) => { list.push(mod); have.add(norm(mod.text)); added++; };
    for (const [side, mods] of [['Prefix', stats.mods.prefix || []], ['Suffix', stats.mods.suffix || []]]) {
      for (const m of mods) {
        if (!m?.text || !m.appliesTo?.length || skip(m)) continue;
        if (m.appliesTo.includes('All')) { add(catalog.common ||= [], toCatalogMod(m, 'common', side)); continue; }
        for (const type of m.appliesTo) {
          const t = catalog.types?.[type];
          if (t && !(t.mods || []).some(x => norm(x.text) === norm(m.text))) add(t.mods ||= [], toCatalogMod(m, type, side));
        }
      }
    }
    // unique tablets: uses from "N uses remaining"
    for (const u of stats.uniqueTablets || []) {
      const t = catalog.types?.[u.name];
      const uses = (u.implicit || []).map(l => /(\d+)\s+uses?\s+remaining/i.exec(l)).find(Boolean);
      if (t && uses && t.usesPerTablet == null) t.usesPerTablet = Number(uses[1]);
    }
    return { added };
  }
  return { augment, toCatalogMod, norm };
});
