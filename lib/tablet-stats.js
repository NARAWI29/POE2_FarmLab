// Adds tablet mods from the game files (data/tablet-stats.generated.js -> globalThis.TABLET_STATS) that the
// hand-checked tablet-catalog.js does not list yet. Additive only: catalog entries and its `excluded` list win,
// so a new patch shows up in the planner without anyone editing tablet-catalog.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.ExileTabletStats = factory(); if (root.TABLET_CATALOG && root.TABLET_STATS) root.ExileTabletStats.augment(root.TABLET_CATALOG, root.TABLET_STATS); }
})(globalThis, function () {
  'use strict';
  // Comparison key: numbers / ranges / "a" / "an" -> #, plural -s dropped ("an additional Shrine" == "1 additional Shrines").
  const norm = s => String(s || '').toLowerCase()
    .replace(/\([^)]*\)|[\d.]+/g, '#')
    .replace(/\b(an|a)\b/g, '#')
    .replace(/[—–]/g, '-')
    .replace(/([a-z]{2,}(?:ss|x|sh|ch))es\b/g, '$1') // Abysses -> abyss
    .replace(/([a-z]{2,}[^s\W])s\b/g, '$1') // Shrines -> shrine, Abyss stays
    .replace(/\s+/g, ' ').trim();
  const RANGE = /\((-?[\d.]+)\s*[-—–]\s*(-?[\d.]+)\)/;

  /** Generated mod -> catalog mod shape ({id, scope, side, text, min, max, template, unit, note}). */
  function toCatalogMod(m, scope, side, version) {
    const r = RANGE.exec(m.text);
    return {
      id: 'gen-' + m.gameId, scope, side,
      text: m.text.replace(/\((-?[\d.]+)\s*-\s*(-?[\d.]+)\)/g, '($1—$2)'),
      min: r ? Number(r[1]) : null, max: r ? Number(r[2]) : null,
      template: r ? m.text.replace(RANGE, '{value}') : m.text,
      unit: r && m.text.slice(r.index + r[0].length).startsWith('%') ? '%' : '',
      note: 'จากไฟล์เกม ' + (version || '') + ' (ยังไม่อยู่ในรายการที่ตรวจด้วยมือ)', generated: true,
    };
  }

  function augment(catalog, stats) {
    if (!catalog || !stats?.mods) return { added: 0 };
    const excluded = (catalog.excluded || []).map(norm);
    // Match only inside the generated mod's own scope (common for "All", else each type in appliesTo):
    // a common mod must never be taken for / aliased to an Overseer-only mod with similar wording.
    const listOf = scope => (scope === 'common' ? (catalog.common ||= []) : (catalog.types?.[scope] ? (catalog.types[scope].mods ||= []) : null));
    const isExcluded = m => excluded.some(x => x.includes(norm(m.text)));
    let added = 0;
    for (const [side, mods] of [['Prefix', stats.mods.prefix || []], ['Suffix', stats.mods.suffix || []]]) {
      for (const m of mods) {
        if (!m?.text || !m.appliesTo?.length || isExcluded(m)) continue;
        const key = norm(m.text);
        for (const scope of m.appliesTo.includes('All') ? ['common'] : m.appliesTo) {
          const list = listOf(scope);
          if (!list) continue;
          const known = list.find(x => norm(x.text) === key);
          if (known) {
            // an id saved from an earlier generated mod keeps working once the mod is added to tablet-catalog.js by hand
            if (!known.generated && m.gameId) {
              const alias = 'gen-' + m.gameId;
              if (!(known.idAliases ||= []).includes(alias)) known.idAliases.push(alias);
            }
            continue;
          }
          list.push(toCatalogMod(m, scope, side, stats.gameVersion));
          added++;
        }
      }
    }
    // uses per tablet: bases from the game files, unique tablets from "N uses remaining"
    for (const b of stats.bases || []) {
      const t = catalog.types?.[b.content];
      if (t && b.uses && t.usesPerTablet == null) t.usesPerTablet = Number(b.uses);
    }
    for (const u of stats.uniqueTablets || []) {
      const t = catalog.types?.[u.name];
      const uses = (u.implicit || []).map(l => /(\d+)\s+uses?\s+remaining/i.exec(l)).find(Boolean);
      if (t && uses && t.usesPerTablet == null) t.usesPerTablet = Number(uses[1]);
    }
    return { added };
  }
  return { augment, toCatalogMod, norm };
});
