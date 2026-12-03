// App settings (new key exile-farm-settings-v1). Unknown fields are preserved.
(function (root) {
  'use strict';
  const K = (root.ExileKeys || require('./storage-keys.js')).KEYS;
  const DEFAULTS = Object.freeze({
    league: 'auto', // 'auto' or an exact league name
    resolvedLeague: null, // {league, method, at}
    backupReminderDays: 7,
    lastBackupAt: null,
    tsvValueColumn: 'I', // where estimated loot value goes in the Sheet: 'I' (Unsold) or 'H' (Gross sold)
    priceTolerance: 0.10,
    gggHours: 6,
    baselineDivPerHour: null, // opportunity cost: what you would earn per hour doing something else
    defaultWaystoneCostDivine: 0, // pre-filled input cost per map for new session panels
    sheetWebAppUrl: '', // Apps Script /exec URL (this browser only)
    priceWatch: ['Exalted Orb', 'Chaos Orb'], // items for the Price History export
  });

  function read(storage) {
    try {
      const raw = JSON.parse(storage.getItem(K.settings));
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...DEFAULTS, ...raw } : { ...DEFAULTS };
    } catch {
      return { ...DEFAULTS };
    }
  }
  function write(storage, patch) {
    const next = { ...read(storage), ...patch };
    storage.setItem(K.settings, JSON.stringify(next));
    return next;
  }
  const api = {
    DEFAULTS,
    get: (storage = root.localStorage) => read(storage),
    set: (patch, storage = root.localStorage) => write(storage, patch),
  };
  root.ExileSettings = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
