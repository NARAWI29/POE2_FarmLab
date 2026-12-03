'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { match } = require('../lib/trade-stats-live.js');

const explicit = [
  ['explicit.stat_2017682521', '#% increased Pack Size in Map'],
  ['explicit.stat_1', 'Map contains # additional Azmeri Spirits'],
  ['explicit.stat_2', 'Map contains # additional Abysses'],
];

test('exact template matches map to trade ids', () => {
  assert.deepEqual(match(['{value}% increased Pack Size in Map'], explicit), { '{value}% increased Pack Size in Map': 'explicit.stat_2017682521' });
});

test('loose "1 additional" match fills gaps but never overrides a known id', () => {
  assert.deepEqual(match(['Map contains 1 additional Abysses'], explicit), { 'Map contains 1 additional Abysses': 'explicit.stat_2' });
  assert.deepEqual(match(['Map contains 1 additional Abysses'], explicit, { 'Map contains 1 additional Abysses': 'explicit.static' }), {});
  assert.deepEqual(match(['Unknown text'], explicit), {});
});
