// Browser side: resolve the league, fetch GGG exchange + poe.ninja + POE2 Scout in parallel
// through the /api proxies, reconcile with PriceEngine and return a cache object that is
// backward compatible with exile-farm-price-cache-v1.
(function (root) {
  'use strict';
  const P = root.PriceEngine, S = root.ExileSettings;

  async function getJson(url, params = {}) {
    const u = new URL(url, root.location.href);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    const response = await fetch(u.toString(), { headers: { Accept: 'application/json' } });
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.json()).error || ''; } catch { /* ignore */ }
      throw new Error(`HTTP ${response.status} ${u.pathname}${detail ? ' — ' + detail : ''}`);
    }
    return response.json();
  }

  /** Run async jobs with at most `limit` in flight (be gentle with third-party APIs). */
  async function pool(items, limit, fn) {
    const queue = [...items];
    const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift());
    });
    await Promise.all(workers);
  }

  let configPromise = null, namesPromise = null;
  const config = () => configPromise || (configPromise = root.ExileContentData ? root.ExileContentData.load() : getJson('contentDrops.json'));
  const gggNames = () => namesPromise || (namesPromise = getJson('data/exchange-items.json')
    .then(d => Object.fromEntries(Object.entries(d.items || {}).map(([id, [name]]) => [id, name])))
    .catch(() => ({})));

  /** League choice: manual setting wins; otherwise official list via /api/leagues; scout as last resort. */
  async function resolveLeague({ refresh = false } = {}) {
    const settings = S.get();
    if (settings.league && settings.league !== 'auto') return { league: settings.league, method: 'manual' };
    const cached = settings.resolvedLeague;
    if (!refresh && cached?.league && Date.now() - Date.parse(cached.at) < 3600e3) return cached;
    try {
      const data = await getJson('/api/leagues');
      if (!data.recommended) throw new Error('no league');
      const resolved = { league: data.recommended, method: data.method, candidates: data.candidates || [], at: new Date().toISOString() };
      S.set({ resolvedLeague: resolved });
      return resolved;
    } catch (error) {
      const leaguesList = await getJson('/api/poe2scout', { path: 'poe2/Leagues' });
      const league = leaguesList.find(x => x.IsCurrent && !/\b(?:HC|SSF)\b/i.test(x.Value || ''));
      if (!league?.Value) throw new Error('หาลีกปัจจุบันไม่ได้ทั้งจาก official และ POE2 Scout — เลือกลีกเองที่หัวหน้าเว็บ');
      const resolved = { league: league.Value, method: 'poe2scout-fallback', candidates: [league.Value], at: new Date().toISOString() };
      S.set({ resolvedLeague: resolved });
      return resolved;
    }
  }

  function neededCategories(cfg) {
    const categories = new Set(['currency']);
    for (const group of [cfg.contentTypes, cfg.extraItems]) {
      for (const entries of Object.values(group || {})) {
        for (const e of entries || []) if (e.type === 'exchange') categories.add(e.scoutCategory || String(e.priceType || '').toLowerCase());
      }
    }
    return categories;
  }
  function neededUniques(cfg) {
    const out = [];
    for (const entries of Object.values(cfg.uniqueItems || {})) for (const e of entries || []) out.push({ name: e.name, category: e.scoutCategory || 'accessory' });
    for (const entries of Object.values(cfg.extraItems || {})) for (const e of entries || []) if (e.type === 'unique') out.push({ name: e.name, category: e.scoutCategory || 'accessory' });
    // Tablets: config name is the long scout Text ("Freedom of Faith Ritual Precursor Tablet"); scout `Name`
    // and ninja `name` are the short unique name (= config `type`). Match on that, store under config name.
    for (const e of cfg.tabletItems || []) out.push({ name: e.name, category: e.scoutCategory || 'map', alias: e.type });
    return out;
  }

  async function fetchScout(league, cfg) {
    const catalog = [], prices = {}, ids = {};
    const path = suffix => 'poe2/Leagues/' + encodeURIComponent(league) + '/' + suffix;
    const pages = async (endpoint, category, wanted = null) => {
      let page = 1, total = 1;
      const search = wanted ? (wanted.alias || wanted.name) : '';
      do {
        const r = await getJson('/api/poe2scout', { path: path(endpoint + '/ByCategory'), category, page, perPage: 100, referenceCurrency: 'divine', search });
        total = Math.max(1, Number(r.Pages) || 1);
        for (const item of r.Items || []) {
          const kind = endpoint === 'Uniques' ? 'unique' : 'currency';
          let name = (kind === 'unique' ? item.Name : item.Text) || item.Text || item.Name;
          if (wanted) {
            if (![item.Name, item.Text].some(n => n && (n === wanted.name || n === wanted.alias))) continue;
            name = wanted.name;
          }
          if (!name) continue;
          const divine = Number(item.CurrentPrice);
          if (divine > 0) prices[name] = divine;
          catalog.push({ name, category, kind, quantity: Number(item.CurrentQuantity) || 0 });
          if (kind === 'currency' && item.BaseItemTypeId) ids[item.BaseItemTypeId] = name;
        }
        page++;
      } while (page <= total && page <= 20);
    };
    const leaguesList = await getJson('/api/poe2scout', { path: 'poe2/Leagues' });
    const meta = leaguesList.find(l => l.Value === league);
    // One failed request (e.g. a 429 on one unique) must not drop the whole Scout source.
    const jobs = [...[...neededCategories(cfg)].map(c => () => pages('Currencies', c)), ...neededUniques(cfg).map(u => () => pages('Uniques', u.category, u))];
    const failures = [];
    await pool(jobs, 3, job => job().catch(e => { failures.push(e); }));
    if (failures.length === jobs.length && failures.length) throw failures[0];
    return { fetchedAt: new Date().toISOString(), prices, catalog, ids, exaltedPerDivine: Number(meta?.DivinePrice) || null };
  }

  async function fetchNinja(league, cfg) {
    const prices = {}, catalog = [];
    const types = new Set(['Currency']);
    for (const c of neededCategories(cfg)) if (P.CATEGORY_NINJA_TYPE[c]) types.add(P.CATEGORY_NINJA_TYPE[c]);
    const uniques = neededUniques(cfg);
    const uniqueTypes = new Set(uniques.map(u => P.SCOUT_UNIQUE_NINJA_TYPE[u.category]).filter(Boolean));
    const failures = [];
    await Promise.all([...types].map(async type => {
      try {
        const r = await getJson('/api/ninja', { league, type });
        for (const row of r.items || []) {
          prices[row.name] = row.divine;
          catalog.push({ name: row.name, category: P.NINJA_TYPE_CATEGORY[type], kind: 'currency' });
        }
      } catch (e) { failures.push(type + ': ' + e.message); }
    }));
    await Promise.all([...uniqueTypes].map(async type => {
      try {
        const r = await getJson('/api/ninja', { league, type });
        for (const u of uniques) {
          const hit = P.pickNinjaUnique(r.items, u.name) || (u.alias && P.pickNinjaUnique(r.items, u.alias));
          if (hit) prices[u.name] = hit.divine;
        }
      } catch (e) { failures.push(type + ': ' + e.message); }
    }));
    if (!Object.keys(prices).length) throw new Error(failures.join('; ') || 'poe.ninja ไม่มีข้อมูลลีกนี้');
    return { fetchedAt: new Date().toISOString(), prices, catalog, failures };
  }

  async function fetchGgg(league, hours) {
    const r = await getJson('/api/ggg-exchange', { league, hours });
    if (!r.pairs?.length) throw new Error('GGG exchange ยังไม่มีข้อมูลของลีก ' + league);
    return { ...P.gggPrices(r.pairs), fetchedAt: r.fetchedAt, hours: r.hours };
  }

  /** Same item filtering rules as the 0.5 app (minimumExaltedValue / minimumContentChaos). */
  function applyThresholds(cache, cfg) {
    const alwaysInclude = new Set((cfg.currency || []).map(x => x.name));
    const minEx = Number.isFinite(Number(cfg.minimumExaltedValue)) ? Math.max(0, Number(cfg.minimumExaltedValue)) : 1;
    const minChaos = Number.isFinite(Number(cfg.minimumContentChaos)) ? Math.max(0, Number(cfg.minimumContentChaos)) : 10;
    const contentCategories = new Set([...neededCategories(cfg)].filter(c => c !== 'currency'));
    // Like the 0.5 app: tablets (cfg.tabletItems) are inputs, never hidden by the content threshold.
    const tablets = new Set((cfg.tabletItems || []).map(t => t.name));
    const contentUniques = new Set(neededUniques(cfg).map(u => u.name).filter(n => !tablets.has(n)));
    for (const [name, item] of Object.entries(cache.items)) {
      if (alwaysInclude.has(name) || tablets.has(name)) continue;
      if (Number(item.exalted) < minEx) { delete cache.items[name]; continue; }
      if ((contentCategories.has(item.category) || contentUniques.has(name)) && Number(item.chaos) < minChaos) delete cache.items[name];
    }
    // Warnings only for items that are still listed.
    const rateWarnings = cache.warnings.filter(w => !w.includes(': ') || w.startsWith('อัตรา') || w.startsWith('poe.ninja') || w.startsWith('ชื่อ currency'));
    const itemWarnings = Object.values(cache.items).filter(i => i.price?.status === 'warn').map(i => `${i.name}: ${i.price.warnings.join(', ')}`);
    cache.warnings = [...rateWarnings, ...itemWarnings];
    return cache;
  }

  async function refresh() {
    const cfg = await config();
    const settings = S.get();
    const { league, method } = await resolveLeague();
    const errors = {};
    const settle = (name, promise) => promise.catch(e => { errors[name] = e.message; return null; });
    const [ggg, ninja, scout, names] = await Promise.all([
      settle('ggg', fetchGgg(league, settings.gggHours)),
      settle('ninja', fetchNinja(league, cfg)),
      settle('scout', fetchScout(league, cfg)),
      gggNames(),
    ]);
    if (!ggg && !ninja && !scout) throw new Error('ดึงราคาไม่ได้จากทุกแหล่ง: ' + Object.entries(errors).map(([k, v]) => k + ' ' + v).join(' | '));

    // Catalog: scout categories first (they drive the content lists), then ninja, then configured seeds.
    const catalog = [...(scout?.catalog || []), ...(ninja?.catalog || [])];
    for (const c of cfg.currency || []) catalog.push({ name: c.name, category: 'currency', kind: 'currency' });
    for (const u of neededUniques(cfg)) catalog.push({ name: u.name, category: u.category, kind: 'unique' });

    const merged = P.mergeNames(names, scout?.ids);
    const cache = P.buildCache({ league, catalog, ggg, gggNames: merged.names, ninja, scout, tolerance: settings.priceTolerance });
    if (merged.filled.length) cache.warnings.push(`ชื่อ currency ${merged.filled.length} ตัวยังไม่มีในไฟล์เกม ใช้ชื่อจาก POE2 Scout แทน — รัน npm run data:update`);
    cache.nameFallback = merged.filled;
    cache.leagueMethod = method;
    cache.errors = errors;
    if (ninja?.failures?.length) cache.warnings.push('poe.ninja บางหมวดดึงไม่ได้: ' + ninja.failures.join('; '));
    applyThresholds(cache, cfg);
    if (!Object.keys(cache.items).length) throw new Error('ได้คำตอบแต่ไม่มีรายการราคา');
    return cache;
  }

  const STATUS_LABEL = { ok: '✓', warn: '⚠', 'ggg-only': 'GGG', 'single-source': '1 แหล่ง', 'no-price': '—' };
  /** Short badge + tooltip for one cached item. Works with legacy caches (no .price). */
  function describe(item, cache) {
    if (!item) return { label: '', title: '', status: 'no-price' };
    const p = item.price;
    if (!p) return { label: '1 แหล่ง', title: 'ราคาเก่าจาก ' + (cache?.provider || 'POE2 Scout') + ' (แหล่งเดียว)', status: 'single-source' };
    const fmt = v => v == null ? '—' : Number(v).toPrecision(4);
    const lines = [
      'ใช้: ' + p.source + (p.spread != null ? ' · spread ' + (p.spread * 100).toFixed(1) + '%' : ''),
      'GGG ' + fmt(p.sources.ggg) + (p.gggVolumeDivine ? ' (vol ' + p.gggVolumeDivine.toFixed(1) + ' div)' : '') + ' · ninja ' + fmt(p.sources.ninja) + ' · scout ' + fmt(p.sources.scout) + ' div',
      ...(p.warnings || []),
      'ดึงเมื่อ ' + new Date(cache?.fetchedAt).toLocaleString(),
    ];
    const spreadText = p.spread != null ? ' ±' + Math.round(p.spread * 100) + '%' : '';
    return { label: (STATUS_LABEL[p.status] || '') + spreadText, title: lines.join('\n'), status: p.status };
  }

  /** One-line status for a price cache, used by every page. */
  function statusLine(cache) {
    if (!cache) return 'ยังไม่มีราคา — กด Refresh หรือกรอกเอง';
    const src = cache.sources || {};
    const parts = [];
    if (src.ggg) parts.push('GGG ' + new Date(src.ggg.fetchedAt).toLocaleTimeString() + ' (' + (src.ggg.hours?.length || 0) + ' ชม.)');
    if (src.ninja) parts.push('ninja ' + new Date(src.ninja.fetchedAt).toLocaleTimeString());
    if (src.scout) parts.push('scout ' + new Date(src.scout.fetchedAt).toLocaleTimeString());
    const legacy = !cache.schema || cache.schema < 2 ? ' · cache เก่า (แหล่งเดียว) — กด Refresh' : '';
    const warn = cache.warnings?.length ? ` · ⚠ ${cache.warnings.length} รายการต่างเกิน ${(Number(cache.tolerance || 0.1) * 100).toFixed(0)}%` : '';
    const failed = Object.keys(cache.errors || {}).length ? ' · ดึงไม่ได้: ' + Object.keys(cache.errors).join(', ') : '';
    return `${cache.leagueName || cache.league} · ${cache.provider}${parts.length ? ' · ' + parts.join(' · ') : ''} · ${new Date(cache.fetchedAt).toLocaleString()}${warn}${failed}${legacy}`;
  }

  root.PriceSources = { resolveLeague, refresh, describe, statusLine, applyThresholds, neededCategories, neededUniques };
})(globalThis);
