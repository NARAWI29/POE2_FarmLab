// TSV rows for the "Farming Log" tab of the Google Sheet "PoE2 Farm Strategy Data".
// Header row checked on 2026-12-03 (input columns A-K only):
//   A Date | B League | C Strategy / Mechanic | D Map tier | E Maps run | F Time (min) |
//   G Input cost (div) | H Gross loot sold (div) | I Unsold value (div) | J Deaths | K Notes
// L Net / M Div per hour / N ROI are ARRAYFORMULAs living in row 1 and spilling down:
// anything pasted into L:N breaks the spill, so every row is exactly 11 cells.
(function (root) {
  'use strict';
  const COLUMNS = ['Date', 'League', 'Strategy / Mechanic', 'Map tier', 'Maps run', 'Time (min)',
    'Input cost (div)', 'Gross loot sold (div)', 'Unsold value (div)', 'Deaths', 'Notes'];

  function dateOf(iso, timeZone) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  }

  function num(value, digits = 4) {
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '';
    return String(Number(Number(value).toFixed(digits)));
  }

  /** Text cells: no tabs/newlines, and no leading = + - @ (Sheets would run it as a formula). */
  function text(value) {
    const s = String(value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  }

  function mode(values) {
    const counts = new Map();
    for (const v of values) if (v !== undefined && v !== null && v !== '') counts.set(v, (counts.get(v) || 0) + 1);
    let best = null, n = 0;
    for (const [v, c] of counts) if (c > n || (c === n && Number(v) > Number(best))) { best = v; n = c; }
    return best;
  }

  /** Value of one finished map in Divine, using the price snapshot taken when it was finished. */
  function mapValueDivine(map) {
    const rate = Number(map?.priceSnapshot?.exaltedPerDivine);
    const exalted = Object.values(map?.drops || {}).reduce((sum, r) => sum + (Number(r.qty) || 0) * (Number(r.price) || 0), 0);
    if (!exalted) return { divine: 0, known: true };
    return rate > 0 ? { divine: exalted / rate, known: true } : { divine: 0, known: false };
  }

  function valueCells(valueDivine, column) {
    const v = num(valueDivine);
    return column === 'H' ? [v, ''] : ['', v];
  }

  /** One Sheet row for a finished farming session (planner / map-log flow). */
  function sessionRow(session, opts = {}) {
    const maps = (session?.maps || []).filter(m => m.status === 'done');
    const contents = [...new Set(maps.flatMap(m => (m.tabletSnapshot || []).map(t => t.contentType)).filter(Boolean))];
    const tiers = maps.map(m => Number(m.waystone?.tier)).filter(Number.isFinite);
    const wallMs = Math.max(0, Date.parse(session?.endedAt || '') - Date.parse(session?.startedAt || '')) || 0;
    const inMapMs = maps.reduce((s, m) => s + (Number(m.durationMs) || 0), 0);
    let value = 0, unknown = 0;
    for (const m of maps) { const v = mapValueDivine(m); value += v.divine; if (!v.known) unknown++; }
    const snaps = maps.map(m => m.priceSnapshot).filter(p => p?.fetchedAt).sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt));
    const league = opts.league || snaps[0]?.league || '';
    const notes = [
      'EFL session ' + String(session?.id || '').slice(0, 8),
      'in-map ' + (inMapMs / 60000).toFixed(1) + ' min',
      tiers.length && Math.min(...tiers) !== Math.max(...tiers) ? 'tiers ' + Math.min(...tiers) + '-' + Math.max(...tiers) : '',
      unknown ? unknown + ' map(s) without Ex/Div rate (value excluded)' : '',
      'value = estimated market value',
      opts.notes || '',
    ].filter(Boolean).join(' · ');
    return [
      dateOf(session?.startedAt, opts.timeZone),
      text(league),
      text(contents.length ? contents.join(' + ') : 'No tablet'),
      num(mode(tiers), 0),
      num(maps.length, 0),
      num(wallMs / 60000, 1),
      num(opts.inputCostDivine),
      ...valueCells(value, opts.valueColumn),
      num(opts.deaths, 0),
      text(notes),
    ];
  }

  /**
   * One Sheet row for a saved farm batch (farm.html). `net` is the result of Farm.netValue(batch, config, cache).
   */
  function batchRow(batch, net, opts = {}) {
    const strategy = (batch?.content || '') + (batch?.delirium ? ' + Delirium' : '');
    const notes = [
      batch?.name, batch?.city, batch?.map,
      net && !net.cost?.complete ? 'tablet cost incomplete' : '',
      net && !net.gross?.complete ? 'some drops unpriced' : '',
      'value = estimated market value',
      opts.notes || '',
    ].filter(Boolean).join(' · ');
    return [
      dateOf(batch?.updatedAt || batch?.createdAt, opts.timeZone),
      text(opts.league || batch?.priceSnapshot?.leagueName || batch?.priceSnapshot?.league || ''),
      text(strategy),
      num(batch?.tier, 0),
      num(batch?.maps, 0),
      num(opts.minutes, 1),
      num(net?.costDivine),
      ...valueCells(net?.grossDivine, opts.valueColumn),
      num(opts.deaths, 0),
      text(notes),
    ];
  }

  function toTSV(rows) {
    for (const row of rows) if (row.length !== COLUMNS.length) throw new Error('TSV row must have exactly ' + COLUMNS.length + ' cells (A-K)');
    return rows.map(row => row.join('\t')).join('\n');
  }

  const api = { COLUMNS, dateOf, num, text, mode, mapValueDivine, sessionRow, batchRow, toTSV };
  root.ExileTSV = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
