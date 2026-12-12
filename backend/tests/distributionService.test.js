'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculatePresentationDistribution } = require('../src/services/distributionService');

test('calculates exact 75% / 25% split for divisible pool (1000 coins)', () => {
  const result = calculatePresentationDistribution([
    { id: 1, participant_id: 10, participant_code: 'P002', full_name: 'Priya', amount: 500, created_at: '2026-01-01T10:00:00Z' },
    { id: 2, participant_id: 11, participant_code: 'P003', full_name: 'Rohan', amount: 300, created_at: '2026-01-01T10:00:05Z' },
    { id: 3, participant_id: 12, participant_code: 'P004', full_name: 'Ananya', amount: 200, created_at: '2026-01-01T10:00:10Z' }
  ]);

  assert.equal(result.totalInvested, 1000);
  assert.equal(result.presenterShare, 750);
  assert.equal(result.investorPool, 250);
  assert.equal(result.investorPoolDistributed, 250);
  assert.equal(result.unallocatedDust, 0);
  assert.deepEqual(
    result.allocations.map((a) => a.rewardAmount),
    [125, 75, 50]
  );
});

test('never creates extra coins on indivisible totals and breaks ties deterministically', () => {
  // Pool = 400 -> Presenter = 300, InvestorPool = 100
  // Proportions: 150/400 * 100 = 37.5, 150/400 * 100 = 37.5, 100/400 * 100 = 25
  // Earliest 150 investor receives the +1 largest remainder coin -> [38, 37, 25]
  const res400 = calculatePresentationDistribution([
    { id: 1, participant_id: 2, amount: 150, created_at: '2026-01-01T10:00:00Z' },
    { id: 2, participant_id: 3, amount: 150, created_at: '2026-01-01T10:00:02Z' },
    { id: 3, participant_id: 4, amount: 100, created_at: '2026-01-01T10:00:03Z' }
  ]);

  assert.equal(res400.presenterShare, 300);
  assert.equal(res400.investorPoolDistributed, 100);
  assert.equal(res400.unallocatedDust, 0);
  assert.deepEqual(res400.allocations.map((a) => a.rewardAmount), [38, 37, 25]);

  // Pool = 303 (not divisible by 4) -> floor(303*0.75)=227, floor(303*0.25)=75, dust=1 (zero extra coins!)
  const res303 = calculatePresentationDistribution([
    { id: 1, participant_id: 2, amount: 101, created_at: '2026-01-01T10:00:00Z' },
    { id: 2, participant_id: 3, amount: 202, created_at: '2026-01-01T10:00:01Z' }
  ]);

  assert.equal(res303.presenterShare, 227);
  assert.equal(res303.investorPool, 75);
  assert.equal(res303.investorPoolDistributed, 75);
  assert.equal(res303.unallocatedDust, 1);
  assert.equal(
    res303.presenterShare + res303.investorPoolDistributed + res303.unallocatedDust,
    res303.totalInvested
  );
  assert.deepEqual(res303.allocations.map((a) => a.rewardAmount), [25, 50]);
});

test('handles zero investments cleanly', () => {
  const res = calculatePresentationDistribution([]);
  assert.equal(res.totalInvested, 0);
  assert.equal(res.presenterShare, 0);
  assert.equal(res.investorPool, 0);
  assert.equal(res.allocations.length, 0);
});
