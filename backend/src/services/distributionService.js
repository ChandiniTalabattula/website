'use strict';

const { GAME_RULES } = require('../config/constants');

/**
 * Deterministic, integer-safe 75% / 25% investment distribution calculator.
 *
 * Rounding Policy (No Extra Coins Created):
 * 1. Total pool T = sum of whole-number investments.
 * 2. Presenter allocation = floor(T * 75 / 100).
 * 3. Investor pool target = floor(T * 25 / 100).
 *    Because floor(0.75 * T) + floor(0.25 * T) <= T, total distributed coins can NEVER exceed T.
 *    Any sub-coin remainder when T is not divisible by 4 stays as unallocatedDust (0 or 1 coin).
 * 4. Individual investor rewards from investorPool use integer Largest-Remainder (Hamilton) method:
 *    - Base reward = floor((investorPool * inv.amount) / T)
 *    - Remaining coins = investorPool - sum(baseRewards)
 *    - +1 coin awarded to investors with highest ((investorPool * inv.amount) % T),
 *      tie-broken deterministically by earliest investment (created_at ASC, id ASC).
 */
function calculatePresentationDistribution(investments) {
  const ordered = [...investments].sort((a, b) => {
    const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
    if (tA !== tB) return tA - tB;
    return Number(a.id || 0) - Number(b.id || 0);
  });

  const totalInvested = ordered.reduce((sum, inv) => sum + Number(inv.amount), 0);

  if (totalInvested <= 0 || ordered.length === 0) {
    return {
      totalInvested: 0,
      investorCount: 0,
      presenterShare: 0,
      investorPool: 0,
      investorPoolDistributed: 0,
      unallocatedDust: 0,
      allocations: []
    };
  }

  const presenterShare = Math.floor((totalInvested * GAME_RULES.PRESENTER_SHARE_PERCENT) / 100);
  const investorPool = Math.floor((totalInvested * GAME_RULES.INVESTOR_POOL_PERCENT) / 100);

  const prelim = ordered.map((inv, idx) => {
    const amt = Number(inv.amount);
    const numerator = investorPool * amt;
    const baseReward = Math.floor(numerator / totalInvested);
    const remNumerator = numerator % totalInvested;
    const shareBasisPoints = Math.round((amt * 10000) / totalInvested);
    return {
      index: idx,
      investmentId: inv.id,
      investorUserId: inv.participant_id ?? inv.investorUserId,
      participantCode: inv.participant_code ?? inv.participantCode ?? '',
      fullName: inv.full_name ?? inv.fullName ?? '',
      investedAmount: amt,
      sharePercentage: shareBasisPoints / 100,
      baseReward,
      remNumerator,
      createdAt: inv.created_at || null
    };
  });

  const sumBase = prelim.reduce((s, item) => s + item.baseReward, 0);
  let leftover = investorPool - sumBase;

  const byRemainder = [...prelim].sort((a, b) => {
    if (b.remNumerator !== a.remNumerator) return b.remNumerator - a.remNumerator;
    return a.index - b.index;
  });

  const extraFlags = new Array(prelim.length).fill(0);
  for (let i = 0; i < byRemainder.length && leftover > 0; i += 1) {
    extraFlags[byRemainder[i].index] = 1;
    leftover -= 1;
  }

  const allocations = prelim.map((item) => {
    const rewardAmount = item.baseReward + extraFlags[item.index];
    return {
      investmentId: item.investmentId,
      investorUserId: item.investorUserId,
      participantCode: item.participantCode,
      fullName: item.fullName,
      investedAmount: item.investedAmount,
      sharePercentage: item.sharePercentage,
      rewardAmount
    };
  });

  const investorPoolDistributed = allocations.reduce((s, a) => s + a.rewardAmount, 0);
  const unallocatedDust = totalInvested - presenterShare - investorPoolDistributed;

  return {
    totalInvested,
    investorCount: allocations.length,
    presenterShare,
    investorPool,
    investorPoolDistributed,
    unallocatedDust,
    allocations
  };
}

module.exports = {
  calculatePresentationDistribution
};
