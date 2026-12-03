#!/usr/bin/env node
// Game-data pipeline: regenerate data/*.json from the extracted game files
// published by repoe-fork (https://github.com/repoe-fork/poe2), instead of editing by hand.
//
//   node scripts/update-game-data.mjs            # refresh data/ (safe, reversible via git)
//   node scripts/update-game-data.mjs --check    # exit 1 if data/ is out of date (for CI)
//
// Outputs
//   data/game-data.json            game version + timestamps (shown as the data badge on every page)
//   data/exchange-items.json       Metadata id -> [name, item class] for every exchange-tradable class
//   data/tablet-mods.generated.json regular Precursor Tablet mods in TABLET_CATALOG format
//   data/tablet-diff.json          what differs between tablet-catalog.js and the game files
//   data/tablet-trade-stats.generated.json  catalog template -> official trade2 stat id
//       (pathofexile.com blocks Vercel's IPs, so this is fetched here, on a home connection)
//
// tablet-catalog.js itself is NOT overwritten: uniques and in-game wording need a human check
// (see README "TODO for 1.0").
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPOE = 'https://repoe-fork.github.io/poe2/';
const RAW = 'https://raw.githubusercontent.com/repoe-fork/poe2/master/';
const CHECK = process.argv.includes('--check');

const EXCHANGE_CLASSES = new Set([
  'StackableCurrency', 'SoulCore', 'MapFragment', 'Omen', 'UncutSkillGemStackable', 'UncutSupportGemStackable',
  'UncutReservationGemStackable', 'PinnacleKeyStackable', 'Support Skill Gem', 'VaultKey', 'Expedition2Logbooks',
  'AtlasCurrency', 'Breachstone', 'IncubatorStackable', 'DelveStackableSocketableCurrency',
]);
// Tablet suffix spawn tags -> tablet type names used by the app.
export const TABLET_TAGS = {
  tower_augment_breach: 'Breach', tower_augment_expedition: 'Expedition', tower_augment_delirium: 'Delirium',
  tower_augment_ritual: 'Ritual', tower_augment_map_boss: 'Overseer', tower_augment_abyss: 'Abyss',
  tower_augment_incursion: 'Temple',
};

async function getJson(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'ExileFarmLab-data-pipeline' } });
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  return response.json();
}
async function getText(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  return (await response.text()).trim();
}

/** "[ContainsBreach|Breaches] in Map" -> "Breaches in Map"; "[Rarity]" -> "Rarity". */
export function stripMarkup(text) {
  return String(text || '').replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

/** Convert one game mod text line into the app's catalog shape. */
export function toCatalogMod(text) {
  const clean = stripMarkup(text).replace(/\s*\n\s*/g, ' ').trim();
  const range = clean.match(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/);
  if (!range) return { text: clean, template: clean, min: null, max: null, unit: '' };
  const template = clean.replace(range[0], '{value}');
  return {
    text: clean.replace(range[0], `(${range[1]}—${range[2]})`),
    template,
    min: Number(range[1]),
    max: Number(range[2]),
    unit: template.includes('{value}%') ? '%' : '',
  };
}

export function buildTabletMods(mods) {
  const common = [], types = {};
  for (const [id, mod] of Object.entries(mods)) {
    if (mod.domain !== 'tablet' || !['prefix', 'suffix'].includes(mod.generation_type)) continue;
    const weights = (mod.spawn_weights || []).filter(w => w.weight > 0).map(w => w.tag);
    if (!weights.length) continue; // disabled in this game version
    const side = mod.generation_type === 'prefix' ? 'Prefix' : 'Suffix';
    const base = { gameId: id, side, ...toCatalogMod(mod.text), note: '' };
    if (weights.includes('default')) common.push({ id: 'common-' + id, scope: 'common', ...base });
    for (const tag of weights) {
      const type = TABLET_TAGS[tag];
      if (!type) continue;
      (types[type] ||= { unique: false, base: type, mods: [] }).mods.push({ id: `${type}-${id}`, scope: type, ...base });
    }
  }
  return { common, types };
}

export function diffTablets(current, generated) {
  const templates = list => new Set(list.map(m => m.template));
  const out = { common: {}, types: {} };
  const cmp = (a, b) => ({
    onlyInApp: [...templates(a)].filter(t => !templates(b).has(t)),
    onlyInGame: [...templates(b)].filter(t => !templates(a).has(t)),
  });
  out.common = cmp(current.common || [], generated.common);
  for (const [type, info] of Object.entries(current.types || {})) {
    if (info.unique) continue;
    out.types[type] = cmp(info.mods || [], generated.types[type]?.mods || []);
  }
  return out;
}

async function loadCatalog() {
  const code = await readFile(path.join(ROOT, 'tablet-catalog.js'), 'utf8');
  const sandbox = { globalThis: {} };
  vm.runInNewContext(code, sandbox);
  return sandbox.globalThis.TABLET_CATALOG;
}

async function main() {
  const version = await getText(RAW + 'version.txt');
  const [baseItems, mods] = await Promise.all([getJson(REPOE + 'base_items.min.json'), getJson(REPOE + 'mods.min.json')]);

  const exchangeItems = {};
  for (const [id, item] of Object.entries(baseItems)) {
    if (EXCHANGE_CLASSES.has(item.item_class) && item.name) exchangeItems[id] = [item.name, item.item_class];
  }
  const tabletMods = buildTabletMods(mods);
  const catalog = await loadCatalog();
  const diff = diffTablets(catalog, tabletMods);
  let tradeStats = null;
  try {
    const stats = await getJson('https://www.pathofexile.com/api/trade2/data/stats');
    const explicit = (stats.result || []).find(g => g.id === 'explicit')?.entries.map(e => [e.id, e.text]) || [];
    const { match } = require('../lib/trade-stats-live.js');
    const templates = [...new Set([...(catalog.common || []), ...Object.values(catalog.types || {}).flatMap(t => t.mods || [])].map(m => m.template))];
    const sandbox = { globalThis: {} };
    vm.runInNewContext(await readFile(path.join(ROOT, 'tablet-trade-stats.js'), 'utf8'), sandbox);
    const existing = sandbox.globalThis.TABLET_TRADE_STATS?.stats || {};
    tradeStats = { source: 'GGG trade2 data/stats', stats: match(templates, explicit, existing) };
  } catch (error) {
    console.warn('trade2 stats skipped:', error.message);
  }

  const files = {
    'exchange-items.json': { gameVersion: version, source: 'repoe-fork/poe2 base_items', items: exchangeItems },
    'tablet-mods.generated.json': { gameVersion: version, source: 'repoe-fork/poe2 mods (domain=tablet)', ...tabletMods },
    'tablet-diff.json': { gameVersion: version, ...diff },
  };
  if (tradeStats) files['tablet-trade-stats.generated.json'] = tradeStats;
  const dataDir = path.join(ROOT, 'data');
  await mkdir(dataDir, { recursive: true });
  let stale = false;
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dataDir, name), next = JSON.stringify(content, null, name === 'exchange-items.json' ? 0 : 1) + '\n';
    const prev = await readFile(file, 'utf8').catch(() => '');
    if (prev !== next) {
      stale = true;
      if (!CHECK) await writeFile(file, next);
      console.log((CHECK ? 'STALE ' : 'wrote ') + 'data/' + name);
    }
  }
  const meta = path.join(dataDir, 'game-data.json');
  const prevMeta = JSON.parse(await readFile(meta, 'utf8').catch(() => '{}'));
  if (stale || prevMeta.gameVersion !== version) {
    if (!CHECK) {
      await writeFile(meta, JSON.stringify({
        ...prevMeta,
        gameVersion: version,
        generatedAt: new Date().toISOString(),
        sources: { repoe: 'https://github.com/repoe-fork/poe2' },
      }, null, 1) + '\n');
    }
    stale = true;
  }
  const changes = Object.entries(diff.types).filter(([, d]) => d.onlyInApp.length || d.onlyInGame.length).length;
  console.log(`game ${version}: ${Object.keys(exchangeItems).length} exchange items, ` +
    `${tabletMods.common.length} common tablet mods, ${changes} tablet types differ from tablet-catalog.js`);
  if (CHECK && stale) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exit(1); });
}
