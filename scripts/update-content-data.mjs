#!/usr/bin/env node
// Content -> item mapping + full Precursor Tablet stats, regenerated from live sources every run.
// Built to run unattended for every future patch (1.0, 1.1, 1.2 ...): nothing about contents,
// tablet types or item lists is hard-coded. New contents/tablets/items are discovered automatically.
//
//   node scripts/update-content-data.mjs           # refresh data/content-*.json + data/tablet-stats.generated.json
//   node scripts/update-content-data.mjs --check   # exit 1 if the game version moved since last run
//
// Sources (each one fails soft: if a source is down, the previous data for that source is kept and
// flagged "stale" instead of wiping it)
//   1. repoe-fork/poe2 (extracted game files)   tablet bases, every tablet mod (prefix/suffix/unique) with
//                                                tiers, weights, tags, level; content list from tablet bases
//   2. poe2db.tw/us/<Content>                     drop source: "<Content> Item", "<Content> Unique",
//                                                "<Boss> Unique" cards + unique tablet mod lines
//   3. POE2 Scout categories (+ BaseItemTypeId)  price category + metadata id for each item
//   4. poe.ninja exchange types                  second price category (cross-check)
//
// Outputs
//   data/content-items.generated.json   { gameVersion, league, contents: { <Content>: { items: [...] } }, items: { <name>: {...} } }
//   data/tablet-stats.generated.json    { gameVersion, bases: [...], mods: { prefix, suffix, unique }, uniqueTablets: [...] }
//   data/content-diff.json              what changed since the previous run (added / removed / moved items, new contents, tablet mod changes)
//
// Rules for each item's dropSources[] (confidence high = trust as drop source, medium = price category / unconfirmed):
//   evidence "poe2db-item" / "poe2db-unique" / "poe2db-boss"  -> confidence high (page says it comes from that content)
//   evidence "poe2db-list" (card named just "<Content> /n")    -> high only if a trade category agrees, else medium
//   evidence "scout-category" / "ninja-type" only               -> confidence medium (trade category named after the content;
//                                                                 categories are NOT always drop sources, e.g. Abyss omens sit in "ritual")
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const CHECK = process.argv.includes('--check');
const REPOE = 'https://repoe-fork.github.io/poe2/';
const P2DB = 'https://poe2db.tw/us/';
const SCOUT = 'https://api.poe2scout.com/poe2/';
const NINJA = 'https://poe.ninja/poe2/api/economy/';
const UA = { 'User-Agent': process.env.UPSTREAM_USER_AGENT || 'ExileFarmLab-data-pipeline' };

// Contents that are not tablets but drop tradable items. Extra names only help discovery;
// a missing poe2db page is fine (it is reported, not fatal). Add a name here when GGG adds a mechanic
// without a tablet; tablet contents are found automatically from the game files.
const EXTRA_CONTENTS = ['Essence', 'Strongbox', 'Rogue Exiles', 'Azmeri', 'Shrine', 'Verisium', 'Trial of Chaos', 'Sekhemas', 'Delve', 'Heist'];
// poe2db page name when it differs from the tablet/content name (only needed when poe2db uses another word).
const P2DB_ALIAS = { Temple: 'Incursion', Overseer: 'Map_Boss', Strongbox: 'Strongboxes', 'Rogue Exiles': 'Rogue_Exiles', Shrine: 'Shrines', 'Trial of Chaos': 'Trial_of_Chaos', Sekhemas: 'Trial_of_the_Sekhemas' };
// Trade category -> content, matched by words (works for new categories too: a scout category whose label
// contains a content name is linked to that content).
// Trade categories that are item kinds, not contents (never reported as "unmatched").
const GENERIC_CATEGORIES = new Set(['currency', 'fragments', 'runes', 'uncutgems', 'lineagesupportgems', 'idol', 'ultimatum', 'vaal', 'vaultkeys']);
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

async function get(url, type = 'json') {
  const r = await fetch(url, { headers: { ...UA, ...(type === 'text' ? { 'User-Agent': 'Mozilla/5.0 ExileFarmLab' } : {}) } });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return type === 'json' ? r.json() : r.text();
}
async function readJson(file, fallback) { try { return JSON.parse(await readFile(path.join(DATA, file), 'utf8')); } catch { return fallback; } }
const stripMarkup = t => String(t || '').replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1').replace(/\s*\n\s*/g, ' / ').trim();
const decode = s => s.replace(/&#0*39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const clean = s => decode(String(s).replace(/<br\s*\/?>/g, ' / ').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').replace(/—/g, '-').trim();

// ---------- 1. game files ----------
async function gameFiles() {
  const [version, bases, mods] = await Promise.all([
    get('https://raw.githubusercontent.com/repoe-fork/poe2/master/version.txt', 'text').catch(() => null),
    get(REPOE + 'base_items.min.json').catch(() => get(REPOE + 'base_items.json')),
    get(REPOE + 'mods.min.json').catch(() => get(REPOE + 'mods.json')),
  ]);
  const tabletBases = Object.entries(bases)
    .filter(([, b]) => b.item_class === 'TowerAugmentation' && b.release_state === 'released')
    .map(([id, b]) => {
      const impl = (b.implicits || []).map(m => mods[m]).filter(Boolean);
      const usesStat = impl.flatMap(m => m.stats || []).find(s => /_to_x_maps|uses/i.test(s.id));
      const typeTag = (b.tags || []).find(t => t.startsWith('tower_augment_'));
      return {
        name: b.name, content: b.name.replace(/\s*Tablet$/, ''), metadataId: id, dropLevel: b.drop_level, typeTag,
        implicit: impl.map(m => stripMarkup(m.text)), uses: usesStat ? usesStat.max : null,
      };
    });
  const tagToContent = Object.fromEntries(tabletBases.map(b => [b.typeTag, b.content]));
  const out = { prefix: [], suffix: [], unique: [] };
  for (const [id, m] of Object.entries(mods)) {
    if (m.domain !== 'tablet' || !out[m.generation_type]) continue;
    const weights = (m.spawn_weights || []).filter(w => w.weight > 0);
    if (m.generation_type !== 'unique' && !weights.length) continue; // disabled this version
    const tags = weights.map(w => w.tag);
    const tabletTypes = tags.map(t => tagToContent[t]).filter(Boolean);
    out[m.generation_type].push({
      gameId: id, group: (m.groups || [])[0] || null, type: m.type, requiredLevel: m.required_level,
      text: stripMarkup(m.text), stats: (m.stats || []).map(s => ({ id: s.id, min: s.min, max: s.max })),
      appliesTo: tabletTypes.length ? tabletTypes : (tags.includes('tower_augment') || tags.includes('default') ? ['All'] : tags),
      weights: Object.fromEntries(weights.map(w => [tagToContent[w.tag] || w.tag, w.weight])),
    });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => (a.group || '').localeCompare(b.group || '') || a.requiredLevel - b.requiredLevel);
  return { version: version || null, tabletBases, tabletMods: out };
}

// ---------- 2. poe2db ----------
function parseP2db(html) {
  const cards = [];
  const re = /<div id="([^"]+)" class="tab-pane[^"]*">([\s\S]*?)(?=<div id="[^"]+" class="tab-pane|<div id="markContent"|$)/g;
  let m;
  while ((m = re.exec(html))) {
    const h = m[2].match(/<h5 class="card-header">([\s\S]*?)<\/h5>/);
    if (!h) continue;
    const rawHeader = clean(h[1]);
    const counted = /\/\s*\d+\s*$/.test(rawHeader); // "Essence /95" = item list; bare "Essence" = mechanic text
    const header = rawHeader.replace(/\s*\/\s*\d+\s*$/, '');
    const items = [];
    for (const col of m[2].split('<div class="col">').slice(1)) {
      const un = col.match(/<span class="uniqueName">([\s\S]*?)<\/span>/);
      const tl = col.match(/<span class="uniqueTypeLine">([\s\S]*?)<\/span>/);
      let name, typeLine = '';
      if (un) { name = clean(un[1]); typeLine = tl ? clean(tl[1]) : ''; }
      else { const a = col.match(/<div class="flex-grow-1 ms-2">\s*(?:<div>)?\s*<a[^>]*>([\s\S]*?)<\/a>/); if (!a) continue; name = clean(a[1]); }
      const implicit = [...col.matchAll(/<div class="implicitMod">([\s\S]*?)<\/div>/g)].map(x => clean(x[1]));
      const explicit = [...col.matchAll(/<div class="explicitMod">([\s\S]*?)<\/div>/g)].map(x => clean(x[1]));
      items.push({ name, typeLine, implicit, explicit });
    }
    cards.push({ header, counted, items });
  }
  return cards;
}
async function poe2dbContent(content) {
  const page = P2DB_ALIAS[content] || content.replace(/\s+/g, '_');
  const url = P2DB + page;
  const cards = parseP2db(await get(url, 'text'));
  const res = { url, items: [], uniqueTablets: [] };
  const key = norm(content), pkey = norm(page);
  for (const c of cards) {
    const h = norm(c.header);
    let evidence = null;
    if (h === key + 'item' || h === pkey + 'item') evidence = 'poe2db-item';
    else if (c.counted && (h === key || h === pkey)) evidence = 'poe2db-list'; // e.g. "Essence /95" = item-class list, not proof of drop source
    else if (h === key + 'unique' || h === pkey + 'unique') evidence = 'poe2db-unique';
    else if (/unique$/.test(h) && !/ref$|mtx$/.test(h)) evidence = 'poe2db-boss';
    if (!evidence) continue;
    const boss = evidence === 'poe2db-boss' ? c.header.replace(/\s*Unique$/i, '') : undefined;
    const seen = new Set();
    for (const it of c.items) {
      if (seen.has(it.name)) continue; seen.add(it.name);
      res.items.push({ name: it.name, typeLine: it.typeLine || undefined, evidence, boss, card: c.header });
      if (/Tablet$/.test(it.typeLine || '')) res.uniqueTablets.push({ name: it.name, base: it.typeLine, content, implicit: it.implicit, explicit: it.explicit, source: url });
    }
  }
  return res;
}

// ---------- 3/4. trade categories ----------
async function tradeCategories() {
  const leagues = await get(SCOUT + 'Leagues');
  const league = (leagues.find(l => l.IsCurrent && !/^(HC|SSF)|Hardcore|Standard|Ruthless/i.test(l.Value)) || {}).Value;
  const enc = encodeURIComponent(league);
  const cats = await get(`${SCOUT}Leagues/${enc}/Items/Categories`);
  const scout = {};
  for (const [kind, list] of [['Currencies', cats.CurrencyCategories || []], ['Uniques', cats.UniqueCategories || []]]) {
    for (const c of list) {
      let page = 1, pages = 1;
      while (page <= pages) {
        const r = await get(`${SCOUT}Leagues/${enc}/${kind}/ByCategory?category=${c.ApiId}&page=${page}&perPage=100&referenceCurrency=divine`);
        pages = r.Pages || 1; page++;
        for (const x of r.Items || []) {
          const name = kind === 'Uniques' ? (x.Name || x.Text) : x.Text;
          scout[name] ||= { scoutCategory: c.ApiId, scoutLabel: c.Label, scoutApiId: x.ApiId, metadataId: x.BaseItemTypeId || null, kind: kind === 'Uniques' ? 'unique' : 'exchange', baseType: kind === 'Uniques' ? x.Type : undefined };
        }
      }
    }
  }
  // poe.ninja: types are discovered from Scout labels + previous run, so new ones get tried automatically.
  const prev = await readJson('content-items.generated.json', {});
  const types = new Set([...(prev.ninjaTypes || []), 'Currency', 'Fragments', 'Abyss', 'UncutGems', 'LineageSupportGems', 'Essences', 'SoulCores', 'Idols', 'Runes', 'Ritual', 'Expedition', 'Delirium', 'Breach',
    ...(cats.CurrencyCategories || []).map(c => c.Label.replace(/[^A-Za-z]/g, ''))]);
  const ninja = {}, okTypes = [];
  for (const t of types) {
    try {
      const d = await get(`${NINJA}exchange/current/overview?league=${enc}&type=${t}`);
      if (!(d.items || []).length) continue;
      okTypes.push(t);
      for (const i of d.items) ninja[i.name] ||= t;
    } catch { /* type not offered */ }
  }
  return { league, scout, scoutLabels: (cats.CurrencyCategories || []).map(c => [c.ApiId, c.Label]), ninja, ninjaTypes: okTypes };
}

// ---------- merge ----------
function contentForCategory(label, contents) {
  const l = norm(label);
  if (!l) return null;
  return contents.find(c => l.includes(norm(c)) || (P2DB_ALIAS[c] && l.includes(norm(P2DB_ALIAS[c])))) || null;
}

async function main() {
  const prevItems = await readJson('content-items.generated.json', {});
  const prevTablets = await readJson('tablet-stats.generated.json', {});
  const stale = [];
  let gf = null;
  try { gf = await gameFiles(); } catch (e) { stale.push('repoe: ' + e.message); }
  const version = gf?.version || prevItems.gameVersion || null;
  if (CHECK) {
    const moved = version && version !== prevItems.gameVersion;
    console.log(moved ? `out of date: ${prevItems.gameVersion} -> ${version}` : `up to date (${version})`);
    process.exit(moved ? 1 : 0);
  }
  const tabletContents = gf ? gf.tabletBases.map(b => b.content) : Object.keys(prevItems.contents || {}).filter(c => prevItems.contents[c].tablet);
  const contents = [...new Set([...tabletContents, ...EXTRA_CONTENTS, ...Object.keys(prevItems.contents || {})])];

  let trade = null;
  try { trade = await tradeCategories(); } catch (e) { stale.push('trade categories: ' + e.message); }
  // Without POE2 Scout / poe.ninja every item would lose scoutCategory / kind and the site would drop them:
  // keep the previous files untouched instead of writing (and opening a PR with) broken data.
  if (!trade && Object.keys(prevItems.items || {}).length) {
    console.warn('STALE: trade categories unavailable, previous content data kept:', stale.join(' ; '));
    return;
  }

  const result = {}, items = {}, uniqueTablets = [], missingPages = [];
  const add = (content, name, src) => {
    const it = items[name] ||= { name, dropSources: [] };
    let ds = it.dropSources.find(d => d.content === content);
    if (!ds) it.dropSources.push(ds = { content, evidence: [] });
    if (!ds.evidence.includes(src.evidence)) ds.evidence.push(src.evidence);
    if (src.boss) ds.boss = src.boss;
    if (src.typeLine) it.typeLine = src.typeLine;
  };
  for (const content of contents) {
    const base = gf?.tabletBases.find(b => b.content === content);
    result[content] = { tablet: base ? base.name : null, poe2db: null, stale: false };
    try {
      const p = await poe2dbContent(content);
      result[content].poe2db = p.url;
      for (const it of p.items) add(content, it.name, it);
      uniqueTablets.push(...p.uniqueTablets);
      if (!p.items.length) missingPages.push(`${content}: page has no item cards (${p.url})`);
    } catch (e) {
      missingPages.push(`${content}: ${e.message}`);
      const old = prevItems.contents?.[content];
      if (old?.items?.length && old.stale !== undefined) { // keep last good data
        result[content].stale = true;
        for (const n of old.items) for (const d of prevItems.items?.[n]?.dropSources || []) if (d.content === content) for (const ev of d.evidence) if (ev.startsWith('poe2db')) add(content, n, { evidence: ev, boss: d.boss });
      }
    }
  }
  if (trade) {
    for (const [name, s] of Object.entries(trade.scout)) {
      const c = contentForCategory(s.scoutLabel, contents) || contentForCategory(s.scoutCategory, contents);
      if (c) add(c, name, { evidence: 'scout-category' });
    }
    for (const [name, t] of Object.entries(trade.ninja)) {
      const c = contentForCategory(t, contents);
      if (c) add(c, name, { evidence: 'ninja-type' });
    }
  }
  if (trade) {
    for (const [name, s] of Object.entries(trade.scout)) {
      if (s.kind !== 'unique' || !/Tablet$/.test(s.baseType || '') || uniqueTablets.some(u => u.name === name)) continue;
      const url = P2DB + name.replace(/'/g, '%27').replace(/\s+/g, '_');
      try {
        const html = await get(url, 'text');
        const content = (gf?.tabletBases.find(b => s.baseType.includes(b.content)) || {}).content || 'Generic';
        uniqueTablets.push({ name, base: s.baseType, content,
          implicit: [...html.matchAll(/<div class="implicitMod">([\s\S]*?)<\/div>/g)].map(x => clean(x[1])),
          explicit: [...html.matchAll(/<div class="explicitMod">([\s\S]*?)<\/div>/g)].map(x => clean(x[1])), source: url });
        if (content) add(content, name, { evidence: 'poe2db-unique', typeLine: s.baseType });
      } catch (e) { missingPages.push(`unique tablet ${name}: ${e.message}`); }
    }
  }
  for (const it of Object.values(items)) {
    const s = trade?.scout[it.name];
    if (s) Object.assign(it, { metadataId: s.metadataId, kind: s.kind, scoutCategory: s.scoutCategory, scoutApiId: s.scoutApiId, baseType: s.baseType });
    if (trade?.ninja[it.name]) it.ninjaType = trade.ninja[it.name];
    it.tradable = Boolean(s || trade?.ninja[it.name]);
    it.dropSources = rateDropSources(it.dropSources);
  }
  for (const c of contents) result[c].items = Object.values(items).filter(i => i.dropSources.some(d => d.content === c)).map(i => i.name).sort();
  for (const c of contents) if (!result[c].items.length && !result[c].tablet) delete result[c];

  const contentOut = {
    generatedAt: new Date().toISOString(), gameVersion: version, league: trade?.league || prevItems.league || null,
    sources: { gameFiles: 'repoe-fork/poe2', dropSource: P2DB, priceCategory: ['api.poe2scout.com', 'poe.ninja'] },
    stale, missingPages,
    // trade categories that matched no content: a new mechanic? add its name to EXTRA_CONTENTS (or P2DB_ALIAS)
    unmatchedCategories: (trade?.scoutLabels || []).filter(([id, label]) => !GENERIC_CATEGORIES.has(id) && !contentForCategory(label, contents) && !contentForCategory(id, contents)).map(([id, label]) => `${id} (${label})`),
    ninjaTypes: trade?.ninjaTypes || prevItems.ninjaTypes || [], scoutCategories: trade?.scoutLabels || prevItems.scoutCategories || [],
    contents: result, items: Object.fromEntries(Object.entries(items).sort(([a], [b]) => a.localeCompare(b))),
  };
  const tabletOut = gf ? {
    generatedAt: contentOut.generatedAt, gameVersion: version, source: 'repoe-fork/poe2 mods (domain=tablet) + poe2db unique tablets',
    bases: gf.tabletBases, mods: gf.tabletMods, uniqueTablets: dedupe(uniqueTablets),
  } : { ...prevTablets, stale: true };

  // diff vs previous run (feeds the auto PR body)
  const diff = { from: prevItems.gameVersion || null, to: version, generatedAt: contentOut.generatedAt, contents: { added: [], removed: [] }, items: { added: [], removed: [], moved: [] }, tablets: { modsAdded: [], modsRemoved: [], modsChanged: [], basesAdded: [], basesRemoved: [], uniquesAdded: [], uniquesRemoved: [] } };
  const pc = Object.keys(prevItems.contents || {}), nc = Object.keys(result);
  diff.contents.added = nc.filter(c => !pc.includes(c)); diff.contents.removed = pc.filter(c => !nc.includes(c));
  const srcKey = it => (it?.dropSources || []).map(d => d.content).sort().join('+');
  for (const n of Object.keys(items)) { const o = prevItems.items?.[n]; if (!o) diff.items.added.push(n); else if (srcKey(o) !== srcKey(items[n])) diff.items.moved.push({ name: n, from: srcKey(o), to: srcKey(items[n]) }); }
  for (const n of Object.keys(prevItems.items || {})) if (!items[n]) diff.items.removed.push(n);
  if (gf && prevTablets.mods) {
    const flat = t => Object.fromEntries(['prefix', 'suffix', 'unique'].flatMap(k => (t.mods?.[k] || []).map(m => [m.gameId, m.text + '|' + JSON.stringify(m.weights)])));
    const a = flat(prevTablets), b = flat(tabletOut);
    diff.tablets.modsAdded = Object.keys(b).filter(k => !(k in a)); diff.tablets.modsRemoved = Object.keys(a).filter(k => !(k in b));
    diff.tablets.modsChanged = Object.keys(b).filter(k => k in a && a[k] !== b[k]);
    const bn = x => (x.bases || []).map(y => y.name), un = x => (x.uniqueTablets || []).map(y => y.name);
    diff.tablets.basesAdded = bn(tabletOut).filter(x => !bn(prevTablets).includes(x)); diff.tablets.basesRemoved = bn(prevTablets).filter(x => !bn(tabletOut).includes(x));
    diff.tablets.uniquesAdded = un(tabletOut).filter(x => !un(prevTablets).includes(x)); diff.tablets.uniquesRemoved = un(prevTablets).filter(x => !un(tabletOut).includes(x));
  }
  // Only touch files when real data changed, so the scheduled workflow does not open a PR every 6 hours.
  if (sameData(contentOut, prevItems) && sameData(tabletOut, prevTablets)) { console.log(`content data unchanged (${version})`); return; }
  await mkdir(DATA, { recursive: true });
  await writeFile(path.join(DATA, 'content-items.generated.json'), JSON.stringify(contentOut, null, 1) + '\n');
  await writeFile(path.join(DATA, 'tablet-stats.generated.json'), JSON.stringify(tabletOut, null, 1) + '\n');
  await writeFile(path.join(DATA, 'content-diff.json'), JSON.stringify(diff, null, 1) + '\n');
  await writeFile(path.join(DATA, 'tablet-stats.generated.js'), tabletStatsScript(tabletOut));
  const n = Object.keys(items).length;
  console.log(`content data ${version} | ${Object.keys(result).length} contents | ${n} items | tablets ${tabletOut.bases?.length} bases, ${['prefix', 'suffix', 'unique'].map(k => tabletOut.mods?.[k]?.length).join('/')} mods, ${tabletOut.uniqueTablets?.length} uniques`);
  if (stale.length) console.warn('STALE (kept previous data):', stale.join(' ; '));
  if (missingPages.length) console.warn('poe2db pages without item cards:', missingPages.join(' ; '));
}
function dedupe(list) { const m = new Map(); for (const x of list) if (!m.has(x.name)) m.set(x.name, x); return [...m.values()]; }

/**
 * high = poe2db names it as that content's drop, or poe2db list + a trade category agree (2 independent sources).
 * A trade category that disagrees with a high-confidence drop source is only a price category, so it is dropped.
 */
export function rateDropSources(dropSources) {
  const rated = dropSources.map(d => {
    const direct = d.evidence.some(e => /^poe2db-(item|unique|boss)$/.test(e));
    const both = d.evidence.includes('poe2db-list') && d.evidence.some(e => !e.startsWith('poe2db'));
    return { ...d, confidence: direct || both ? 'high' : 'medium' };
  });
  return rated.some(d => d.confidence === 'high') ? rated.filter(d => d.confidence === 'high') : rated;
}
/** True when nothing but generatedAt differs (the pipeline then leaves the files untouched). */
export function sameData(a, b) {
  return JSON.stringify({ ...a, generatedAt: 0 }) === JSON.stringify({ ...b, generatedAt: 0 });
}
/** Browser copy of the tablet stats, loaded with a plain <script> so the planner can merge it synchronously. */
export function tabletStatsScript(tabletOut) {
  return '// Generated by scripts/update-content-data.mjs: do not edit.\nglobalThis.TABLET_STATS = ' + JSON.stringify(tabletOut) + ';\n';
}
export { parseP2db };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e); process.exit(1); });
}
