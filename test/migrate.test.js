'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MemoryStorage } = require('./helpers');
const M = require('../lib/migrate.js');
const S = require('../lib/settings.js');
const { KEYS } = require('../lib/storage-keys.js');

// A price cache exactly as written by the 0.5-era session-store.js refreshPrices().
const legacyCache = {
  provider: 'POE2 Scout', league: 'forbiddenrites', leagueName: 'Forbidden Rites', fetchedAt: '2026-11-20T00:00:00.000Z',
  items: { 'Regal Orb': { name: 'Regal Orb', category: 'currency', exalted: 1.5, divine: 0.0036, kind: 'currency', quantity: 10, chaos: 0.05 } },
  rates: { exaltedPerDivine: 434.5, chaosPerDivine: 13.5 },
};

test('fresh browser: migrations run, create settings, store level', () => {
  const storage = new MemoryStorage();
  const result = M.run(storage);
  assert.equal(result.level, M.LATEST);
  assert.equal(storage.getItem(KEYS.schema), String(M.LATEST));
  assert.equal(S.get(storage).league, 'auto');
  assert.equal(storage.getItem(KEYS.priceCache), null);
});

test('legacy price cache is tagged, every old field is preserved', () => {
  const storage = new MemoryStorage({ [KEYS.priceCache]: JSON.stringify(legacyCache) });
  M.run(storage);
  const after = JSON.parse(storage.getItem(KEYS.priceCache));
  assert.equal(after.schema, 1);
  assert.equal(after.legacySingleSource, true);
  assert.deepEqual(after.items, legacyCache.items);
  assert.deepEqual(after.rates, legacyCache.rates);
  assert.equal(after.leagueName, 'Forbidden Rites');
});

test('idempotent: running twice changes nothing more', () => {
  const storage = new MemoryStorage({ [KEYS.priceCache]: JSON.stringify(legacyCache) });
  M.run(storage);
  const once = storage.snapshot();
  const second = M.run(storage);
  assert.deepEqual(second.applied, []);
  assert.deepEqual(storage.snapshot(), once);
});

test('new (schema 2) caches and existing settings are not touched', () => {
  const cache = { ...legacyCache, schema: 2 };
  const settings = { league: 'Conquerors of Wraeclast', backupReminderDays: 3 };
  const storage = new MemoryStorage({ [KEYS.priceCache]: JSON.stringify(cache), [KEYS.settings]: JSON.stringify(settings) });
  M.run(storage);
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.priceCache)), cache);
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.settings)), settings);
  assert.equal(S.get(storage).league, 'Conquerors of Wraeclast');
  assert.equal(S.get(storage).tsvValueColumn, 'I');
});

test('corrupt price cache is left alone (kept for backup/recovery)', () => {
  const storage = new MemoryStorage({ [KEYS.priceCache]: '{broken' });
  const result = M.run(storage);
  assert.equal(result.error, undefined);
  assert.equal(storage.getItem(KEYS.priceCache), '{broken');
});

test('original keys are never renamed or removed', () => {
  const initial = {
    [KEYS.session]: '{"id":"s"}', [KEYS.sessionHistory]: '[]', [KEYS.priceCache]: JSON.stringify(legacyCache),
    [KEYS.mapSaved]: '[]', [KEYS.mapDraft]: '{"v":1}', [KEYS.farmBatches]: '[]', [KEYS.farmDraft]: '{}',
  };
  const storage = new MemoryStorage(initial);
  M.run(storage);
  for (const key of Object.keys(initial)) assert.notEqual(storage.getItem(key), null, key);
  for (const key of [KEYS.session, KEYS.sessionHistory, KEYS.mapSaved, KEYS.mapDraft, KEYS.farmBatches, KEYS.farmDraft]) {
    assert.equal(storage.getItem(key), initial[key], key);
  }
});

test('a failing step stops the run without bumping the level', () => {
  const storage = new MemoryStorage({ [KEYS.priceCache]: JSON.stringify(legacyCache) }, 300);
  const result = M.run(storage);
  assert.ok(result.error);
  assert.ok(result.level < M.LATEST);
});
