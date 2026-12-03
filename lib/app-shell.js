// Shared page shell (all pages): runs storage migrations, then adds a bar under the header with
// league picker, data-version badge, backup/restore, backup reminder and price-health dialog.
// Loaded before session-store.js so migrations finish before any page code reads storage.
(function (root) {
  'use strict';
  const S = root.ExileSettings, B = root.ExileBackup, K = root.ExileKeys.KEYS;
  const migration = root.ExileMigrate.run();
  if (migration.error) console.warn('[Exile Farm Lab] migration stopped:', migration.error);

  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const toast = msg => {
    let t = document.getElementById('efl-toast');
    if (!t) { t = el('div', '', 'efl-toast'); t.id = 'efl-toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 4500);
  };
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = el('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function exportBackup(reason = 'manual') {
    const now = new Date();
    S.set({ lastBackupAt: now.toISOString(), lastBackupReason: reason });
    download(B.fileName(now), JSON.stringify(B.create(root.localStorage, now), null, 1));
    renderReminder();
    if (reason === 'manual') toast('ดาวน์โหลด backup แล้ว — เก็บไฟล์ไว้นอกเครื่องด้วย (Drive / USB)');
  }

  async function importBackup(file) {
    try {
      const parsed = B.parse(await file.text());
      const s = B.summarize(parsed);
      const what = [
        s.sessions != null ? `Session history ${s.sessions}` : '', s.activeSession ? 'Session ปัจจุบัน' : '',
        s.farmBatches != null ? `Farm batches ${s.farmBatches}` : '', s.savedPlans != null ? `Saved plans ${s.savedPlans}` : '',
        s.mapDropDrafts ? `ร่างดรอปแมพ ${s.mapDropDrafts}` : '',
      ].filter(Boolean).join(', ');
      const mode = parsed.kind === 'session' ? 'เพิ่ม Session นี้เข้า history' : 'แทนที่ข้อมูลเดิมเฉพาะส่วนที่มีในไฟล์';
      if (!confirm(`นำเข้า ${file.name}\nชนิด: ${parsed.kind}\nข้อมูล: ${what || '—'}\nวิธี: ${mode}\n\nระบบจะดาวน์โหลด backup ของข้อมูลปัจจุบันให้ก่อนเสมอ ดำเนินการต่อ?`)) return;
      exportBackup('pre-import');
      const keepBackupAt = S.get().lastBackupAt;
      const result = B.apply(root.localStorage, parsed);
      root.ExileMigrate.run();
      S.set({ lastBackupAt: keepBackupAt });
      toast(result.written.length ? 'นำเข้าแล้ว — กำลังโหลดหน้าใหม่' : 'Session นี้มีอยู่แล้ว ไม่ได้เพิ่มซ้ำ');
      if (result.written.length) setTimeout(() => location.reload(), 900);
    } catch (error) {
      alert('นำเข้าไม่สำเร็จ: ' + error.message);
    }
  }

  // ---------- bar ----------
  const bar = el('div', undefined, 'efl-bar');
  bar.setAttribute('aria-label', 'League, data version and backup');
  const leagueLabel = el('label', 'League ', 'efl-league');
  const leagueSelect = el('select');
  leagueSelect.setAttribute('aria-label', 'League ที่ใช้ดึงราคา');
  leagueLabel.append(leagueSelect);
  const badge = el('span', 'data …', 'efl-badge');
  const backupBtn = el('button', '⬇ Backup', 'efl-btn'); backupBtn.type = 'button';
  backupBtn.title = 'ดาวน์โหลดข้อมูลทั้งหมดในเบราว์เซอร์นี้ (Session, history, farm batches, plans, ราคา, ตั้งค่า)';
  const restoreLabel = el('label', '⬆ Restore', 'efl-btn');
  const restoreInput = el('input'); restoreInput.type = 'file'; restoreInput.accept = 'application/json,.json'; restoreInput.hidden = true;
  restoreLabel.append(restoreInput);
  const healthBtn = el('button', 'ราคา ⓘ', 'efl-btn'); healthBtn.type = 'button';
  healthBtn.title = 'ดูแหล่งราคา เวลา และ spread ของทุกรายการ';
  const reminder = el('div', undefined, 'efl-reminder'); reminder.hidden = true;
  bar.append(leagueLabel, badge, healthBtn, backupBtn, restoreLabel);

  backupBtn.onclick = () => exportBackup('manual');
  restoreInput.onchange = () => { const f = restoreInput.files[0]; restoreInput.value = ''; if (f) importBackup(f); };

  function renderLeague() {
    const st = S.get();
    const resolved = st.resolvedLeague;
    leagueSelect.replaceChildren();
    const auto = el('option', 'Auto' + (resolved?.league ? ': ' + resolved.league + (resolved.method === 'poe2scout-fallback' ? ' (POE2 Scout)' : resolved.method === 'manual' ? '' : ' (official)') : '')); auto.value = 'auto';
    leagueSelect.append(auto);
    const names = new Set([...(resolved?.candidates || []), ...(st.league !== 'auto' ? [st.league] : [])]);
    for (const n of names) { const o = el('option', n); o.value = n; leagueSelect.append(o); }
    const custom = el('option', 'พิมพ์ชื่อลีกเอง…'); custom.value = '__custom'; leagueSelect.append(custom);
    leagueSelect.value = st.league || 'auto';
    leagueLabel.title = resolved ? `Auto เลือกจาก ${resolved.method} เมื่อ ${new Date(resolved.at).toLocaleString()}` : 'Auto: ใช้รายชื่อลีก official จาก pathofexile.com';
  }
  leagueSelect.onchange = () => {
    let value = leagueSelect.value;
    if (value === '__custom') {
      value = (prompt('ชื่อลีกตามที่แสดงในเว็บ Trade (เช่น Conquerors of Wraeclast)', '') || '').trim();
      if (!value) { renderLeague(); return; }
    }
    S.set({ league: value, resolvedLeague: value === 'auto' ? null : S.get().resolvedLeague });
    renderLeague();
    toast('เปลี่ยนลีกแล้ว — กด Refresh prices เพื่อโหลดราคาของลีกนี้');
    if (value === 'auto' && root.PriceSources) root.PriceSources.resolveLeague({ refresh: true }).then(renderLeague).catch(() => {});
  };

  function renderReminder() {
    const st = S.get();
    const due = B.reminderDue(root.localStorage, st);
    reminder.hidden = !due;
    if (!due) return;
    const days = B.daysSince(st.lastBackupAt);
    reminder.replaceChildren(
      el('span', days === null ? '⚠ ยังไม่เคย backup ข้อมูลฟาร์มในเบราว์เซอร์นี้' : `⚠ ไม่ได้ backup มา ${Math.floor(days)} วัน (ตั้งไว้ ${st.backupReminderDays} วัน)`),
    );
    const now = el('button', 'Backup ตอนนี้', 'efl-btn primary'); now.type = 'button'; now.onclick = () => exportBackup('manual');
    const setDays = el('button', 'ตั้งจำนวนวัน', 'efl-btn'); setDays.type = 'button';
    setDays.onclick = () => {
      const n = Number(prompt('เตือนเมื่อไม่ได้ backup เกินกี่วัน (0 = ปิด)', String(st.backupReminderDays)));
      if (Number.isFinite(n) && n >= 0) { S.set({ backupReminderDays: Math.round(n) }); renderReminder(); }
    };
    reminder.append(now, setDays);
  }

  async function renderBadge() {
    try {
      const r = await fetch('data/game-data.json');
      const d = await r.json();
      const ds = d.datasets || {};
      const pending = Object.values(ds).some(x => x.needs1_0Review);
      badge.textContent = `Game data ${d.gameVersion}` + (pending ? ' · Tablets/Drops 0.5 ⚠' : '');
      badge.title = [
        `ไฟล์เกม (repoe-fork) ${d.gameVersion} — สร้างเมื่อ ${new Date(d.generatedAt).toLocaleString()}`,
        ...Object.entries(ds).map(([k, v]) => `${k}: ${v.file}${v.basedOn ? ' · ข้อมูล ' + v.basedOn : ''}${v.checkedAt ? ' · ตรวจ ' + v.checkedAt : ''}${v.needs1_0Review ? ' · รอตรวจกับ patch 1.0' : ''}${v.live ? ' · live ' + v.live : ''}`),
      ].join('\n');
      badge.classList.toggle('pending', pending);
    } catch {
      badge.textContent = 'Game data ?';
    }
  }

  // ---------- price health dialog ----------
  function openHealth() {
    const cache = root.FarmSession?.prices?.() ?? (() => { try { return JSON.parse(localStorage.getItem(K.priceCache)); } catch { return null; } })();
    const dialog = el('dialog', undefined, 'efl-dialog');
    dialog.append(el('h2', 'แหล่งราคา'));
    dialog.append(el('p', root.PriceSources ? root.PriceSources.statusLine(cache) : '—', 'hint'));
    dialog.append(el('p', 'กฎ: currency ที่มีใน GGG exchange ใช้ราคา GGG (รวม volume หลายชั่วโมง) เทียบกับ ninja และ scout ถ้าต่างเกิน ' +
      Math.round((cache?.tolerance || 0.1) * 100) + '% ขึ้น ⚠ · ไอเทมที่ไม่มีใน exchange ใช้ค่ากลาง ninja/scout · หน่วย Divine', 'hint'));
    if (cache?.warnings?.length) {
      const ul = el('ul', undefined, 'efl-warnings');
      for (const w of cache.warnings) ul.append(el('li', w));
      dialog.append(ul);
    }
    const filter = el('input'); filter.placeholder = 'ค้นหาไอเทม…'; filter.className = 'efl-filter';
    const onlyWarn = el('label', ' เฉพาะ ⚠'); const cb = el('input'); cb.type = 'checkbox'; onlyWarn.prepend(cb);
    const wrap = el('div', undefined, 'efl-table-wrap');
    const draw = () => {
      const table = el('table', undefined, 'efl-table');
      const head = el('tr'); for (const h of ['Item', 'ใช้ (div)', 'แหล่ง', 'GGG', 'ninja', 'scout', 'Spread', 'สภาพคล่อง', 'สถานะ']) head.append(el('th', h));
      table.append(head);
      const q = filter.value.trim().toLowerCase();
      const rows = Object.values(cache?.items || {}).filter(i => (!q || i.name.toLowerCase().includes(q)) && (!cb.checked || i.price?.status === 'warn'))
        .sort((a, b) => (b.divine || 0) - (a.divine || 0)).slice(0, 400);
      const f = v => v == null ? '—' : Number(v).toPrecision(4);
      for (const i of rows) {
        const tr = el('tr'); const p = i.price;
        tr.className = p?.status || 'legacy';
        for (const v of [i.name, f(i.divine), p?.source || cache?.provider || '', f(p?.sources?.ggg), f(p?.sources?.ninja), f(p?.sources?.scout),
          p?.spread != null ? (p.spread * 100).toFixed(1) + '%' : '—', p?.liquidity ? p.liquidity.label + ' ×' + p.liquidity.factor : '—', p ? p.status + (p.warnings?.length ? ' — ' + p.warnings.join(', ') : '') : 'legacy']) tr.append(el('td', v));
        table.append(tr);
      }
      wrap.replaceChildren(table);
    };
    filter.oninput = draw; cb.onchange = draw; draw();
    const close = el('button', 'ปิด', 'efl-btn'); close.type = 'button'; close.onclick = () => dialog.close();
    dialog.append(filter, onlyWarn, wrap, priceHistoryBox(cache), close);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog); dialog.showModal();
  }
  healthBtn.onclick = openHealth;

  // ---------- Sheet: Apps Script URL field + send button (shared) ----------
  function sheetControls(getPayload, afterSend) {
    const box = el('div', undefined, 'efl-sheet');
    if (!root.ExileSheet) return box;
    const url = el('input'); url.type = 'url'; url.placeholder = 'https://script.google.com/macros/s/…/exec'; url.value = S.get().sheetWebAppUrl || '';
    url.setAttribute('aria-label', 'Apps Script web app URL');
    const label = el('label', 'Apps Script URL (เก็บในเบราว์เซอร์นี้เท่านั้น · วิธีตั้งค่าใน apps-script/README.md)'); label.append(url);
    const send = el('button', 'ส่งเข้า Sheet', 'efl-btn primary'); send.type = 'button';
    const status = el('span', '', 'hint');
    send.onclick = async () => {
      const u = url.value.trim();
      if (!root.ExileSheet.validUrl(u)) { status.textContent = 'URL ต้องเป็น https://script.google.com/macros/s/…/exec'; return; }
      S.set({ sheetWebAppUrl: u });
      send.disabled = true; status.textContent = 'กำลังส่ง…';
      try {
        const r = await root.ExileSheet.send(u, getPayload());
        status.textContent = r.duplicate ? 'เคยส่งแล้ว — ไม่ได้เพิ่มซ้ำ' : 'เพิ่ม ' + r.appended + ' แถวใน ' + r.sheet + ' (แถว ' + r.row + ')';
        toast(status.textContent); afterSend?.(r);
      } catch (e) { status.textContent = 'ส่งไม่สำเร็จ: ' + e.message; }
      finally { send.disabled = false; }
    };
    box.append(label, send, status);
    return box;
  }

  // ---------- Price History export (Sheet tab "Price History", A-F) ----------
  function priceHistoryBox(cache) {
    const box = el('details', undefined, 'efl-ph');
    box.append(el('summary', 'Export ราคา → แท็บ Price History (A–F)'));
    if (!root.ExileTSV?.priceHistoryRows || !cache?.items) { box.append(el('p', 'ยังไม่มีราคา', 'hint')); return box; }
    const names = el('textarea'); names.rows = 3; names.value = (S.get().priceWatch || []).join('\n');
    const nl = el('label', 'ไอเทม (บรรทัดละ 1 ชื่อ — ใช้ชื่อเดียวกับในตาราง)'); nl.append(names);
    const preview = el('pre', '', 'efl-preview');
    const list = () => names.value.split(/\n+/).map(x => x.trim()).filter(Boolean);
    const rows = () => root.ExileTSV.priceHistoryRows(cache, list());
    const update = () => { const r = rows(); const missing = list().filter(n => !cache.items[n]); preview.textContent = r.map(x => x.join(' | ')).join('\n') + (missing.length ? '\nไม่มีราคา: ' + missing.join(', ') : ''); };
    names.oninput = () => { S.set({ priceWatch: list() }); update(); };
    const copy = el('button', 'Copy TSV', 'efl-btn'); copy.type = 'button';
    copy.onclick = async () => { try { await navigator.clipboard.writeText(root.ExileTSV.priceTSV(rows())); toast('คัดลอกแล้ว — วางที่คอลัมน์ A ของแถวว่างใน Price History'); } catch { toast('คัดลอกไม่ได้ — เลือกข้อความใน preview แล้ว Ctrl+C'); } };
    box.append(el('p', 'เวลา = เวลาที่แอปดึงราคา (UTC) · G Spread / H Agreed price เป็นสูตรของ Sheet จึงไม่ส่ง', 'hint'), nl, preview, copy,
      sheetControls(() => root.ExileSheet.payload('price-history', rows(), 'prices:' + cache.fetchedAt + ':' + list().join('|').slice(0, 60))));
    update();
    return box;
  }

  // ---------- TSV for the Google Sheet ----------
  /** Adds a "Copy TSV" button to `host`; `buildRow(opts)` returns the 11 cells. */
  function mountTsv(host, buildRow, label = 'Copy TSV → Sheet', idOf = () => '') {
    if (!host || !root.ExileTSV) return;
    const btn = el('button', label, 'efl-btn'); btn.type = 'button';
    btn.title = 'คัดลอกแถวสำหรับแท็บ Farming Log คอลัมน์ A–K (ไม่แตะสูตร L–N)';
    btn.onclick = () => {
      const st = S.get();
      const dialog = el('dialog', undefined, 'efl-dialog');
      dialog.append(el('h2', 'Copy ไป Google Sheet — Farming Log (A–K)'));
      dialog.append(el('p', 'วางที่คอลัมน์ A ของแถวว่างแรก · L Net / M Div per hour / N ROI เป็นสูตรของ Sheet อย่าวางทับ', 'hint'));
      const form = el('div', undefined, 'efl-form');
      const field = (labelText, input) => { const l = el('label', labelText); l.append(input); form.append(l); return input; };
      const inputCost = field('Input cost (div) — เว้นว่าง = ใช้ค่าที่คำนวณจากต้นทุนใน Session (ถ้าตั้งไว้)', Object.assign(el('input'), { type: 'number', step: 'any', min: 0 }));
      const deaths = field('Deaths — เว้นว่าง = รวมจากที่บันทึกรายแมพ', Object.assign(el('input'), { type: 'number', min: 0, step: 1 }));
      const column = field('มูลค่าดรอปที่ประเมิน ใส่คอลัมน์', el('select'));
      for (const [v, t] of [['I', 'I · Unsold value (ยังไม่ได้ขาย)'], ['H', 'H · Gross loot sold (ถือว่าขายตามราคาตลาด)']]) { const o = el('option', t); o.value = v; column.append(o); }
      column.value = st.tsvValueColumn === 'H' ? 'H' : 'I';
      const preview = el('pre', '', 'efl-preview');
      const opts = () => ({ inputCostDivine: inputCost.value === '' ? undefined : Number(inputCost.value), deaths: deaths.value === '' ? undefined : Number(deaths.value), valueColumn: column.value });
      const update = () => {
        try {
          const row = buildRow(opts());
          preview.textContent = root.ExileTSV.COLUMNS.map((c, i) => String.fromCharCode(65 + i) + ' ' + c + ': ' + row[i]).join('\n');
        } catch (e) { preview.textContent = e.message; }
      };
      for (const i of [inputCost, deaths, column]) i.oninput = update;
      const warn = el('p', column.value === 'I' ? '' : '', 'hint');
      const copy = el('button', 'Copy', 'efl-btn primary'); copy.type = 'button';
      copy.onclick = async () => {
        const tsv = root.ExileTSV.toTSV([buildRow(opts())]);
        S.set({ tsvValueColumn: column.value });
        try { await navigator.clipboard.writeText(tsv); toast('คัดลอกแล้ว — วางที่คอลัมน์ A ใน Farming Log'); dialog.close(); }
        catch { preview.textContent = tsv; toast('คัดลอกอัตโนมัติไม่ได้ เลือกข้อความแล้วกด Ctrl+C'); }
      };
      const cancel = el('button', 'ยกเลิก', 'efl-btn'); cancel.type = 'button'; cancel.onclick = () => dialog.close();
      dialog.append(form, preview, warn, cancel, copy, sheetControls(() => root.ExileSheet.payload('farming-log', [buildRow(opts())], 'log:' + idOf()), () => dialog.close()));
      dialog.onclose = () => dialog.remove();
      document.body.append(dialog); dialog.showModal(); update();
    };
    host.append(btn);
    return btn;
  }

  function mount() {
    const header = document.querySelector('header');
    if (header) header.after(bar, reminder); else document.body.prepend(bar, reminder);
    renderLeague(); renderReminder(); renderBadge();
    if (root.PriceSources && S.get().league === 'auto') root.PriceSources.resolveLeague().then(renderLeague).catch(() => {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  root.ExileShell = { toast, exportBackup, importBackup, mountTsv, openHealth, migration };
})(globalThis);
