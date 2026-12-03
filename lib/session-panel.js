// Session summary additions (2.1): input cost + opportunity cost, time split, deaths / failed maps,
// actual sales, liquidity-adjusted unsold value, and strategy comparison with 95% CIs.
(function (root) {
  'use strict';
  const E = root.ExileEcon, S = root.FarmSession, Set_ = root.ExileSettings;
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const f = (n, d = 2) => (n == null || !Number.isFinite(n) ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: d }).format(n));
  const min = ms => f(ms / 60000, 1) + ' min';
  const pct = x => (x == null ? '—' : f(x * 100, 1) + '%');

  function fresh(id) {
    // ended sessions: the history copy has endedAt (the current-session copy may not)
    return S.history().find(x => x.id === id) || (S.get().id === id ? S.get() : null);
  }

  function mount(initial) {
    if (!E || !S || !initial?.id) return;
    const main = document.querySelector('main');
    const anchor = main?.querySelector('section.panel');
    const panel = el('section', undefined, 'panel efl-econ');
    const strat = el('section', undefined, 'panel efl-strat');
    main.insertBefore(panel, anchor);
    main.insertBefore(strat, anchor);

    function render() {
      const s = fresh(initial.id) || initial;
      const prices = S.prices();
      const settings = Set_.get();
      const m = E.metrics(s, { prices, baselineDivPerHour: settings.baselineDivPerHour, now: Date.parse(s.endedAt || '') || Date.now() });
      panel.replaceChildren();
      const head = el('div', undefined, 'section-title'); head.append(el('h2', 'ต้นทุน · ผลตอบแทน · เวลา'));
      panel.append(head);

      // cost inputs
      const form = el('div', undefined, 'efl-econ-form');
      const num = (label, value, onChange, hint) => {
        const l = el('label', label); const i = el('input'); i.type = 'number'; i.min = 0; i.step = 'any'; i.value = value ?? '';
        if (hint) i.placeholder = hint;
        i.onchange = () => { try { onChange(i.value); render(); } catch (e) { alert(e.message); } };
        l.append(i); form.append(l); return i;
      };
      const econ = s.economics || {};
      num('Waystone ต่อแมพ (div)', econ.waystoneCostDivine ?? (settings.defaultWaystoneCostDivine || ''), v => { S.setEconomics(s.id, { waystoneCostDivine: v }); Set_.set({ defaultWaystoneCostDivine: Number(v) || 0 }); }, '0');
      num('ต้นทุนอื่น ทั้ง session (div) — omen, catalyst, …', econ.extraCostDivine ?? '', v => S.setEconomics(s.id, { extraCostDivine: v }), '0');
      num('Baseline div/ชม. (opportunity cost)', settings.baselineDivPerHour ?? '', v => Set_.set({ baselineDivPerHour: v === '' ? null : Number(v) }), 'เช่น 2');
      panel.append(form);

      const cost = m.cost;
      const costNote = cost.configured || cost.tablets
        ? `Waystone ${f(cost.waystone, 3)} + Tablet ${f(cost.tablets, 3)} (ราคา ÷ จำนวนครั้งที่ใช้) + อื่น ๆ ${f(cost.extra, 3)}` + (cost.missing.length ? ` · ไม่มีราคา tablet: ${cost.missing.join(', ')} (ใส่ต้นทุนเองในช่อง "อื่น ๆ")` : '')
        : 'ยังไม่ได้ตั้งต้นทุน — กรอกช่องด้านบน (Net / ROI จะยังไม่หักต้นทุน)';
      panel.append(el('p', costNote, 'hint'));

      const grid = el('div', undefined, 'efl-kpis');
      const kpi = (label, value, title) => { const d = el('div', undefined, 'efl-kpi'); d.append(el('span', label), el('b', value)); if (title) d.title = title; grid.append(d); };
      kpi('เวลาจริง (wall)', min(m.times.wallMs));
      kpi('ในแมพ', min(m.times.inMapMs));
      kpi('พัก (pause)', min(m.times.pausedMs));
      kpi('ระหว่างแมพ (idle)', min(m.times.idleMs), 'wall − ในแมพ − pause: เวลาเตรียมแมพ, ขายของ, ซ่อมเกียร์');
      kpi('แมพ / ล้มเหลว', m.maps + ' / ' + m.failedMaps);
      kpi('ตาย', m.deaths == null ? 'ไม่ได้บันทึก' : String(m.deaths));
      kpi('ต้นทุน (div)', f(cost.divine, 3));
      kpi('มูลค่าดรอปประเมิน', f(m.estimatedDivine, 3), 'ตามราคาตอนจบแต่ละแมพ');
      kpi('ขายจริง (H)', f(m.soldDivine, 3));
      kpi('ยังไม่ขาย (I)', f(m.unsoldDivine, 3));
      kpi('ยังไม่ขาย × สภาพคล่อง', f(m.unsoldLiquidDivine, 3), 'หักตามปริมาณซื้อขายใน GGG exchange: liquid ×1, ok ×0.95, thin ×0.85, illiquid ×0.7, ไม่มีข้อมูล ×0.85');
      kpi('ขายได้เทียบราคาประเมิน', pct(m.realization), 'ยอดขายจริง ÷ มูลค่าประเมินของชิ้นที่ขาย — ต่ำกว่า 100% = ราคาตลาดสูงเกินจริง');
      kpi('Gross (div)', f(m.grossDivine, 3));
      kpi('Net (div)', f(m.netDivine, 3));
      kpi('Div/ชม. (wall)', f(m.divPerHour, 3));
      kpi('Div/ชม. (ในแมพ)', f(m.inMapDivPerHour, 3));
      kpi('ROI', pct(m.roi));
      kpi('เทียบ baseline', m.vsBaseline == null ? '—' : (m.vsBaseline >= 0 ? '+' : '') + f(m.vsBaseline, 3) + ' div/ชม.', 'Div/ชม. (wall) − baseline: บวก = คุ้มกว่าทางเลือกอื่น');
      panel.append(grid);
      if (m.unknownQty) panel.append(el('p', `${m.unknownQty} ชิ้นไม่มีเรท Ex/Div ในแมพนั้น — ไม่ได้นับมูลค่า`, 'hint'));

      // sales
      const sales = el('details', undefined, 'efl-sales'); sales.open = Boolean(s.sales?.length);
      sales.append(el('summary', `ยอดขายจริง (${(s.sales || []).length} รายการ)`));
      const drops = E.dropTotals(s);
      const listId = 'efl-drop-names';
      const dl = el('datalist'); dl.id = listId; for (const name of Object.keys(drops)) { const o = el('option'); o.value = name; dl.append(o); }
      const sf = el('div', undefined, 'efl-sale-form');
      const name = el('input'); name.placeholder = 'ไอเทม'; name.setAttribute('list', listId); name.setAttribute('aria-label', 'ชื่อไอเทมที่ขาย');
      const qty = el('input'); qty.type = 'number'; qty.min = 1; qty.step = 1; qty.placeholder = 'จำนวน'; qty.setAttribute('aria-label', 'จำนวนที่ขาย');
      const total = el('input'); total.type = 'number'; total.min = 0; total.step = 'any'; total.placeholder = 'ได้รวม (div)'; total.setAttribute('aria-label', 'ได้เงินรวมเป็น Divine');
      const add = el('button', '＋ บันทึกการขาย', 'efl-btn'); add.type = 'button';
      add.onclick = () => { try { S.addSale(s.id, { name: name.value, qty: qty.value, divine: total.value }); render(); } catch (e) { alert(e.message); } };
      sf.append(name, qty, total, add, dl);
      sales.append(el('p', 'บันทึกราคาที่ขายได้จริง (รวมทั้งล็อต เป็น Divine) — Copy TSV จะใส่ยอดขายใน H และที่เหลือใน I', 'hint'), sf);
      for (const sale of s.sales || []) {
        const row = el('div', undefined, 'efl-sale');
        const est = drops[sale.name] && drops[sale.name].qty - drops[sale.name].unknown > 0 ? drops[sale.name].divine / (drops[sale.name].qty - drops[sale.name].unknown) * sale.qty : null;
        row.append(el('span', `${sale.name} ×${f(sale.qty, 0)} = ${f(sale.divine, 4)} div` + (est ? ` (ประเมิน ${f(est, 4)} · ${pct(sale.divine / est)})` : '') + ' · ' + new Date(sale.at).toLocaleString()));
        const del = el('button', 'ลบ', 'efl-btn'); del.type = 'button';
        del.onclick = () => { if (confirm('ลบรายการขายนี้?')) { S.removeSale(s.id, sale.id); render(); } };
        row.append(del); sales.append(row);
      }
      panel.append(sales);
      renderStrategies();
    }

    function renderStrategies() {
      const sessions = S.history();
      const cur = S.get();
      if (cur.status === 'done' && !sessions.some(x => x.id === cur.id)) sessions.unshift(cur);
      const rows = E.compareStrategies(sessions);
      strat.replaceChildren();
      const head = el('div', undefined, 'section-title'); head.append(el('h2', 'เปรียบเทียบ Strategy (ทุก session · 95% CI)'));
      strat.append(head, el('p', 'หน่วยวัด = 1 แมพ · Strategy = ชนิด tablet ที่ใส่ · CI กว้าง = ข้อมูลยังน้อย · ต้องมีอย่างน้อย 10 แมพถึงเริ่มสรุปได้ · "ต่างจากอันดับ 1 จริง" = CI ไม่ซ้อนกัน', 'hint'));
      if (!rows.length) { strat.append(el('p', 'ยังไม่มีแมพที่จบแล้ว', 'hint')); return; }
      const wrap = el('div', undefined, 'table-scroll');
      const table = el('table');
      const tr = el('tr'); for (const h of ['Strategy', 'แมพ', 'Session', 'div/แมพ (เฉลี่ย)', '95% CI', 'div/ชม. ในแมพ', '95% CI', 'ล้มเหลว', 'ตาย', 'สรุป']) tr.append(el('th', h));
      const thead = el('thead'); thead.append(tr); table.append(thead);
      const tbody = el('tbody');
      rows.forEach((r, i) => {
        const row = el('tr');
        const ci = c => (c.low == null ? 'n<2' : f(c.low, 3) + ' – ' + f(c.high, 3));
        const verdict = !r.enoughData ? 'ข้อมูลน้อย (' + r.maps + '/10)' : i === 0 ? 'อันดับ 1' : r.distinctFromBest ? 'แย่กว่าอันดับ 1 จริง' : 'ยังแยกจากอันดับ 1 ไม่ได้';
        for (const v of [r.strategy, r.maps, r.sessions, f(r.perMap.mean, 3), ci(r.perMap), f(r.perHour.mean, 2), ci(r.perHour), r.failed, r.deaths, verdict]) row.append(el('td', String(v)));
        tbody.append(row);
      });
      table.append(tbody); wrap.append(table); strat.append(wrap);
    }

    render();
  }

  root.ExileSessionPanel = { mount };
})(globalThis);
