// Full backup / restore of every key the app owns.
// Values are stored as the raw localStorage strings so a restore is byte-for-byte,
// including data the app could not parse (corrupt keys are kept for recovery).
(function (root) {
  'use strict';
  const Keys = root.ExileKeys || require('./storage-keys.js');
  const K = Keys.KEYS;
  const FORMAT = 'exile-farm-lab-backup';
  const VERSION = 1;
  const MAX_BYTES = 20 * 1024 * 1024;

  function ownedKeys(storage) {
    const out = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null && Keys.owns(key)) out.push(key);
    }
    return out.sort();
  }

  function create(storage, now = new Date()) {
    const keys = {};
    for (const key of ownedKeys(storage)) keys[key] = storage.getItem(key);
    return { format: FORMAT, version: VERSION, app: 'Exile Farm Lab', exportedAt: now.toISOString(), keys };
  }

  function fileName(now = new Date()) {
    return 'exile-farm-lab-backup-' + now.toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json';
  }

  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

  /**
   * Parse any supported file into {kind, keys, merge?}:
   *  - full backup (this module)
   *  - legacy farm backup  {format:'exile-farm-backup', version:1, records, draft}   (farm.html export)
   *  - legacy recovery     {format:'exile-farm-recovery', raw, draft}               (farm.html export)
   *  - single session      exile-farm-session.json from session-summary.html      (merged into history)
   */
  function parse(text) {
    if (typeof text !== 'string') throw new Error('ไฟล์ว่างหรืออ่านไม่ได้');
    if (text.length > MAX_BYTES) throw new Error('ไฟล์ใหญ่เกิน 20 MB');
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('ไฟล์ไม่ใช่ JSON'); }
    if (!isObj(data)) throw new Error('รูปแบบไฟล์ไม่ถูกต้อง');

    if (data.format === FORMAT) {
      if (data.version !== VERSION) throw new Error('backup version ' + data.version + ' ใหม่กว่าที่หน้าเว็บนี้รองรับ');
      if (!isObj(data.keys)) throw new Error('backup ไม่มีข้อมูล keys');
      const keys = {};
      for (const [key, value] of Object.entries(data.keys)) {
        if (!Keys.owns(key)) throw new Error('backup มี key ที่ไม่รู้จัก: ' + key);
        if (typeof value !== 'string') throw new Error('ค่าของ ' + key + ' ต้องเป็นข้อความ');
        keys[key] = value;
      }
      return { kind: 'full', exportedAt: data.exportedAt || null, keys };
    }
    if (data.format === 'exile-farm-backup' && data.version === 1) {
      if (!Array.isArray(data.records) || data.records.length > 2000) throw new Error('ไฟล์ farm backup ไม่ถูกต้อง');
      const keys = { [K.farmBatches]: JSON.stringify(data.records) };
      if (isObj(data.draft)) keys[K.farmDraft] = JSON.stringify(data.draft);
      return { kind: 'legacy-farm', exportedAt: data.exportedAt || null, keys };
    }
    if (data.format === 'exile-farm-recovery') {
      if (typeof data.raw !== 'string') throw new Error('ไฟล์ recovery ไม่มีข้อมูลต้นฉบับ');
      const keys = { [K.farmBatches]: data.raw };
      if (isObj(data.draft)) keys[K.farmDraft] = JSON.stringify(data.draft);
      return { kind: 'legacy-recovery', exportedAt: null, keys };
    }
    if (typeof data.id === 'string' && typeof data.startedAt === 'string' && Array.isArray(data.maps)) {
      return { kind: 'session', exportedAt: null, keys: {}, session: data };
    }
    throw new Error('ไม่รู้จักรูปแบบไฟล์นี้');
  }

  function countJsonArray(raw) {
    try { const v = JSON.parse(raw); return Array.isArray(v) ? v.length : null; } catch { return null; }
  }

  /** Human-readable counts for the confirmation dialog. */
  function summarize(parsed) {
    const k = parsed.keys || {};
    return {
      kind: parsed.kind,
      keys: Object.keys(k).length,
      sessions: k[K.sessionHistory] !== undefined ? countJsonArray(k[K.sessionHistory]) : parsed.session ? 1 : null,
      activeSession: k[K.session] !== undefined,
      farmBatches: k[K.farmBatches] !== undefined ? countJsonArray(k[K.farmBatches]) : null,
      savedPlans: k[K.mapSaved] !== undefined ? countJsonArray(k[K.mapSaved]) : null,
      mapDropDrafts: Object.keys(k).filter(x => x.startsWith(Keys.PREFIXES.mapDrops)).length,
    };
  }

  /**
   * Write the parsed backup. Keys in the file replace the same keys in storage; other keys are
   * left untouched. All-or-nothing: on a write error (quota) every touched key is rolled back.
   */
  function apply(storage, parsed) {
    const writes = { ...parsed.keys };
    if (parsed.kind === 'session') {
      let history = [];
      try { history = JSON.parse(storage.getItem(K.sessionHistory)) || []; } catch { throw new Error('ประวัติ Session เดิมอ่านไม่ได้ กรุณา export backup ก่อน'); }
      if (!Array.isArray(history)) throw new Error('ประวัติ Session เดิมอ่านไม่ได้');
      if (history.some(s => s && s.id === parsed.session.id)) return { written: [], skipped: 'session already in history' };
      writes[K.sessionHistory] = JSON.stringify([parsed.session, ...history]);
    }
    const before = {};
    for (const key of Object.keys(writes)) before[key] = storage.getItem(key);
    try {
      for (const [key, value] of Object.entries(writes)) storage.setItem(key, value);
    } catch (error) {
      for (const [key, value] of Object.entries(before)) {
        try { value === null ? storage.removeItem(key) : storage.setItem(key, value); } catch { /* best effort */ }
      }
      throw new Error('บันทึกไม่สำเร็จ (พื้นที่เต็ม?) คืนค่าเดิมแล้ว: ' + error.message);
    }
    return { written: Object.keys(writes) };
  }

  /** Days since the last backup, or null if never. */
  function daysSince(iso, now = new Date()) {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? (now.getTime() - t) / 86400000 : null;
  }

  /** Show the reminder when there is data worth losing and the last backup is too old. */
  function reminderDue(storage, settings, now = new Date()) {
    const limit = Number(settings?.backupReminderDays);
    if (!(limit > 0)) return false;
    const hasData = [K.sessionHistory, K.farmBatches, K.mapSaved].some(key => {
      const raw = storage.getItem(key);
      if (raw === null) return false;
      const n = countJsonArray(raw);
      return n === null ? raw.length > 2 : n > 0;
    }) || (() => {
      // The planner creates an empty active session on first visit; only count it once it has maps.
      try { return (JSON.parse(storage.getItem(K.session))?.maps?.length || 0) > 0; } catch { return storage.getItem(K.session) !== null; }
    })();
    if (!hasData) return false;
    const days = daysSince(settings?.lastBackupAt, now);
    return days === null || days > limit;
  }

  const api = { FORMAT, VERSION, MAX_BYTES, ownedKeys, create, fileName, parse, summarize, apply, daysSince, reminderDue };
  root.ExileBackup = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
