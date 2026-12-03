// Map log additions (2.1): pause/resume timer, deaths and "failed map" for the active map.
// Stored on the active map object in exile-farm-session-v2; finishMap() closes an open pause.
(function (root) {
  'use strict';
  const S = root.FarmSession, E = root.ExileEcon;
  if (!S || !E) return;
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const active = () => { const s = S.get(); return s.maps.find(m => m.id === s.activeMap) || null; };
  if (!active()) return;
  const clock = ms => { const t = Math.floor(ms / 1000); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };

  const box = el('section', undefined, 'panel efl-map-extras');
  const timer = el('b', '0:00', 'efl-timer');
  const pause = el('button', '⏸ Pause', 'efl-btn'); pause.type = 'button';
  const deathsLabel = el('label', 'ตาย ');
  const deaths = el('input'); deaths.type = 'number'; deaths.min = 0; deaths.max = 100; deaths.step = 1; deaths.placeholder = '0';
  deaths.setAttribute('aria-label', 'จำนวนครั้งที่ตายในแมพนี้');
  deathsLabel.append(deaths);
  const failedLabel = el('label', ' แมพล้มเหลว (ตายหมด / boss ไม่ตาย / rip)');
  const failed = el('input'); failed.type = 'checkbox'; failedLabel.prepend(failed);
  const note = el('span', '', 'hint');
  box.append(el('span', 'เวลาในแมพ '), timer, ' ', pause, ' ', deathsLabel, ' ', failedLabel, ' ', note);

  function sync() {
    const m = active();
    if (!m) return;
    const paused = E.isPaused(m);
    timer.textContent = clock(E.activeMs(m));
    pause.textContent = paused ? '▶ Resume' : '⏸ Pause';
    note.textContent = paused ? 'หยุดเวลาอยู่ — ไม่นับเป็นเวลาในแมพ' : (E.pausedMs(m) ? 'พักไปแล้ว ' + clock(E.pausedMs(m)) : '');
    box.classList.toggle('paused', paused);
  }
  const m0 = active();
  deaths.value = Number.isInteger(m0.deaths) ? m0.deaths : '';
  failed.checked = m0.failed === true;
  pause.onclick = () => { const m = active(); if (!m) return; E.isPaused(m) ? S.resumeMap(m.id) : S.pauseMap(m.id); sync(); };
  deaths.onchange = () => { const m = active(); if (m) S.setMapMeta(m.id, { deaths: deaths.value }); };
  failed.onchange = () => { const m = active(); if (m) S.setMapMeta(m.id, { failed: failed.checked }); };

  const finish = document.getElementById('finishMap');
  (finish?.parentElement || document.querySelector('main'))?.insertBefore(box, finish || null);
  sync();
  setInterval(sync, 1000);
})(globalThis);
