'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MemoryStorage } = require('./helpers');
const B = require('../lib/backup.js');
const { KEYS } = require('../lib/storage-keys.js');

// Shapes copied from the live app (session-store.js, farm-core.js, app.js).
const session = { id: 's1', startedAt: '2026-12-01T10:00:00.000Z', endedAt: null, status: 'active', maps: [], activeMap: null, inventory: [] };
const history = [{ ...session, id: 'h1', status: 'done', endedAt: '2026-11-30T12:00:00.000Z' }];
const fixture = () => new MemoryStorage({
  [KEYS.session]: JSON.stringify(session),
  [KEYS.sessionHistory]: JSON.stringify(history),
  [KEYS.priceCache]: JSON.stringify({ provider: 'POE2 Scout', items: {}, rates: {} }),
  [KEYS.mapSaved]: JSON.stringify([{ name: 'p', state: { v: 1 } }]),
  [KEYS.mapDraft]: JSON.stringify({ v: 1, tablets: [] }),
  [KEYS.farmBatches]: JSON.stringify([{ id: 'b1' }, { id: 'b2' }]),
  [KEYS.farmDraft]: '{not json', // corrupt: must still be backed up verbatim
  'exile-farm-map-drops-abc': JSON.stringify({ 'currency:x': { qty: 2 } }),
  'unrelated-site-key': 'keep out of backups',
});

test('create: covers every owned key verbatim, nothing else', () => {
  const storage = fixture();
  const backup = B.create(storage, new Date('2026-12-03T00:00:00Z'));
  assert.equal(backup.format, 'exile-farm-lab-backup');
  assert.equal(backup.version, 1);
  assert.equal(backup.exportedAt, '2026-12-03T00:00:00.000Z');
  for (const key of [KEYS.session, KEYS.sessionHistory, KEYS.priceCache, KEYS.mapSaved, KEYS.mapDraft, KEYS.farmBatches, KEYS.farmDraft, 'exile-farm-map-drops-abc']) {
    assert.equal(backup.keys[key], storage.getItem(key), key);
  }
  assert.equal(backup.keys['unrelated-site-key'], undefined);
  assert.equal(backup.keys[KEYS.farmDraft], '{not json');
});

test('round trip: export -> wipe -> import restores identical storage', () => {
  const source = fixture();
  const text = JSON.stringify(B.create(source));
  const target = new MemoryStorage({ 'unrelated-site-key': 'x' });
  const parsed = B.parse(text);
  assert.equal(parsed.kind, 'full');
  B.apply(target, parsed);
  for (const key of B.ownedKeys(source)) assert.equal(target.getItem(key), source.getItem(key));
  assert.equal(target.getItem('unrelated-site-key'), 'x');
});

test('summarize counts what will be restored', () => {
  const s = B.summarize(B.parse(JSON.stringify(B.create(fixture()))));
  assert.deepEqual({ sessions: s.sessions, farmBatches: s.farmBatches, savedPlans: s.savedPlans, mapDropDrafts: s.mapDropDrafts, activeSession: s.activeSession },
    { sessions: 1, farmBatches: 2, savedPlans: 1, mapDropDrafts: 1, activeSession: true });
});

test('parse rejects unknown keys, non-string values, newer versions and junk', () => {
  const ok = B.create(fixture());
  assert.throws(() => B.parse(JSON.stringify({ ...ok, keys: { evil: 'x' } })), /ไม่รู้จัก/);
  assert.throws(() => B.parse(JSON.stringify({ ...ok, keys: { [KEYS.session]: { a: 1 } } })), /ข้อความ/);
  assert.throws(() => B.parse(JSON.stringify({ ...ok, version: 2 })), /version/);
  assert.throws(() => B.parse('not json'), /JSON/);
  assert.throws(() => B.parse('[]'), /รูปแบบ/);
  assert.throws(() => B.parse(JSON.stringify({ format: 'something-else' })), /ไม่รู้จัก/);
});

test('legacy farm.html backup (exile-farm-backup v1) maps onto the batch keys', () => {
  const legacy = { format: 'exile-farm-backup', version: 1, exportedAt: 'x', records: [{ id: 'old' }], draft: { name: 'd' } };
  const parsed = B.parse(JSON.stringify(legacy));
  assert.equal(parsed.kind, 'legacy-farm');
  const storage = new MemoryStorage();
  B.apply(storage, parsed);
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.farmBatches)), [{ id: 'old' }]);
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.farmDraft)), { name: 'd' });
});

test('legacy recovery file restores the raw batch string', () => {
  const parsed = B.parse(JSON.stringify({ format: 'exile-farm-recovery', raw: '[{"id":"r"}', draft: null }));
  const storage = new MemoryStorage();
  B.apply(storage, parsed);
  assert.equal(storage.getItem(KEYS.farmBatches), '[{"id":"r"}');
  assert.equal(storage.getItem(KEYS.farmDraft), null);
});

test('session-summary export (single session) is merged into history once', () => {
  const storage = fixture();
  const file = JSON.stringify({ ...session, id: 'new', status: 'done' });
  B.apply(storage, B.parse(file));
  const after = JSON.parse(storage.getItem(KEYS.sessionHistory));
  assert.deepEqual(after.map(s => s.id), ['new', 'h1']);
  const again = B.apply(storage, B.parse(file));
  assert.equal(again.written.length, 0);
  assert.equal(JSON.parse(storage.getItem(KEYS.sessionHistory)).length, 2);
});

test('apply is all-or-nothing when the browser storage is full', () => {
  const storage = new MemoryStorage({ [KEYS.farmBatches]: '[]', [KEYS.mapSaved]: '[]' }, 200);
  const big = { format: 'exile-farm-lab-backup', version: 1, keys: { [KEYS.farmBatches]: '[1]', [KEYS.mapSaved]: JSON.stringify(['x'.repeat(500)]) } };
  assert.throws(() => B.apply(storage, B.parse(JSON.stringify(big))), /คืนค่าเดิม/);
  assert.equal(storage.getItem(KEYS.farmBatches), '[]');
  assert.equal(storage.getItem(KEYS.mapSaved), '[]');
});

test('backup reminder: only with data, and only after N days', () => {
  const now = new Date('2026-12-10T00:00:00Z');
  const empty = new MemoryStorage();
  assert.equal(B.reminderDue(empty, { backupReminderDays: 7, lastBackupAt: null }, now), false);
  const storage = fixture();
  assert.equal(B.reminderDue(storage, { backupReminderDays: 7, lastBackupAt: null }, now), true);
  assert.equal(B.reminderDue(storage, { backupReminderDays: 7, lastBackupAt: '2026-12-05T00:00:00Z' }, now), false);
  assert.equal(B.reminderDue(storage, { backupReminderDays: 7, lastBackupAt: '2026-12-01T00:00:00Z' }, now), true);
  assert.equal(B.reminderDue(storage, { backupReminderDays: 0, lastBackupAt: null }, now), false);
  assert.equal(B.daysSince('2026-12-09T00:00:00Z', now), 1);
});
