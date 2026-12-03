// Every localStorage key the app owns. Names and formats of the original keys must never
// change (old browsers still hold that data); new keys are additive.
(function (root) {
  'use strict';
  const KEYS = {
    session: 'exile-farm-session-v2',
    sessionHistory: 'exile-farm-session-history-v1',
    priceCache: 'exile-farm-price-cache-v1',
    mapSaved: 'exile-map-saved',
    mapDraft: 'exile-map-draft',
    farmBatches: 'exile-farm-batches-v1',
    farmDraft: 'exile-farm-draft-v1',
    settings: 'exile-farm-settings-v1', // new in 2.0: league choice, backup reminder
    schema: 'exile-farm-schema', // new in 2.0: migration level
  };
  // Per-map drop drafts written by map-log.js while a map is running.
  const PREFIXES = { mapDrops: 'exile-farm-map-drops-' };
  const FIXED = Object.values(KEYS);
  const owns = key => FIXED.includes(key) || Object.values(PREFIXES).some(p => key.startsWith(p));
  const api = { KEYS, PREFIXES, FIXED, owns };
  root.ExileKeys = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
