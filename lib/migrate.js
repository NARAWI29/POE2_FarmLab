// Versioned, idempotent localStorage migrations. Rules:
//  - never rename or delete the original keys;
//  - only add fields, and keep every field old code reads;
//  - each step runs once (level stored in exile-farm-schema) and must be safe to re-run.
(function (root) {
  'use strict';
  const K = (root.ExileKeys || require('./storage-keys.js')).KEYS;

  const readJson = (storage, key) => {
    const raw = storage.getItem(key);
    if (raw === null) return { exists: false };
    try { return { exists: true, value: JSON.parse(raw) }; } catch { return { exists: true, corrupt: true }; }
  };

  const STEPS = [
    {
      level: 1,
      name: 'price cache: tag pre-2.0 caches as single-source POE2 Scout data',
      run(storage) {
        const cache = readJson(storage, K.priceCache);
        if (!cache.exists || cache.corrupt || !cache.value || typeof cache.value !== 'object') return false;
        const c = cache.value;
        if (c.schema >= 1) return false;
        c.schema = 1;
        c.provider = c.provider || 'POE2 Scout';
        c.legacySingleSource = true;
        storage.setItem(K.priceCache, JSON.stringify(c));
        return true;
      },
    },
    {
      level: 2,
      name: 'settings: create exile-farm-settings-v1 with defaults (league auto, 7-day backup reminder)',
      run(storage) {
        if (storage.getItem(K.settings) !== null) return false;
        const S = root.ExileSettings || require('./settings.js');
        S.set({}, storage);
        return true;
      },
    },
  ];
  const LATEST = STEPS[STEPS.length - 1].level;

  function level(storage) {
    const n = Number(storage.getItem(K.schema));
    return Number.isInteger(n) && n >= 0 ? n : 0;
  }

  function run(storage = root.localStorage) {
    const applied = [];
    let current = level(storage);
    for (const step of STEPS) {
      if (step.level <= current) continue;
      try {
        if (step.run(storage)) applied.push(step.name);
        current = step.level;
        storage.setItem(K.schema, String(current));
      } catch (error) {
        // Stop at the first failing step; data stays as it was and we retry next load.
        return { level: current, applied, error: step.name + ': ' + error.message };
      }
    }
    return { level: current, applied };
  }

  const api = { STEPS, LATEST, level, run };
  root.ExileMigrate = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
