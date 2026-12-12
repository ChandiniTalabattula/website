/* ==========================================================================
   DISTRIBUTION & SCORING CALCULATIONS MODULE
   Business rules:
   - Presenter receives 75% of the total investment pool for their presentation.
   - Investors collectively receive 25%, distributed proportionally.
   - Participants who never invest are INELIGIBLE for the final Top 10.
   ========================================================================== */

(function (global) {
  'use strict';

  /**
   * TODO: FINAL SCORE CALCULATION - PENDING CONFIRMATION
   * Do NOT choose one of these options without business stakeholder confirmation.
   *
   * Options currently under consideration:
   *   OPTION_A: Final virtual coin balance only.
   *   OPTION_B: Presentation marks only (external judge scores).
   *   OPTION_C: Weighted combination of virtual coin balance and presentation marks.
   *
   * Keep this configuration decoupled from presentation distribution logic.
   */
  const SCORING_CONFIG = {
    selectedOption: 'PENDING_CONFIRMATION', // 'PENDING_CONFIRMATION' | 'OPTION_A' | 'OPTION_B' | 'OPTION_C'
    statusLabel: 'Final scoring methodology – Pending confirmation.'
  };

  function roundCoins(value) {
    return Math.round(value * 100) / 100;
  }

  /**
   * Calculates 75% / 25% distribution for a single presentation.
   * Example: Total = 1000 => Presenter = 750, Investor Pool = 250.
   * Investors P02=500 (125), P03=300 (75), P04=200 (50).
   */
  function calculateDistribution(presenterId, presenterName, presentationInvestments) {
    const totalInvested = presentationInvestments.reduce((sum, inv) => sum + inv.amount, 0);
    const presenterShare = roundCoins(totalInvested * 0.75);
    const investorPool = roundCoins(totalInvested * 0.25);

    const allocations = presentationInvestments.map((inv) => {
      const shareRatio = totalInvested > 0 ? inv.amount / totalInvested : 0;
      const reward = roundCoins(investorPool * shareRatio);
      return {
        investorId: inv.investorId,
        investorName: inv.investorName,
        investedAmount: inv.amount,
        sharePercentage: roundCoins(shareRatio * 100),
        rewardAmount: reward
      };
    });

    return {
      presenterId,
      presenterName,
      totalPool: totalInvested,
      investorCount: presentationInvestments.length,
      presenterShare,
      investorPool,
      allocations,
      calculatedAt: new Date().toISOString()
    };
  }

  /**
   * MODULAR WALLET ACCOUNTING - DEBIT ON INVESTMENT
   * Note: Exact treatment of invested principal vs final balance is pending confirmation.
   * Currently deducts invested coins immediately from available balance so a participant
   * cannot over-spend beyond their 1,000 starting coins + earned rewards.
   */
  function applyInvestmentDebit(participant, amount) {
    participant.currentBalance = roundCoins(participant.currentBalance - amount);
    participant.totalInvested = roundCoins(participant.totalInvested + amount);
    participant.investmentCount += 1;
  }

  /**
   * MODULAR WALLET ACCOUNTING - CREDIT ON DISTRIBUTION PUBLISH
   * Credits 75% share to presenter and 25% proportional rewards to investors.
   */
  function applyDistributionCredits(state, distribution) {
    const presenter = state.participants.find((p) => p.id === distribution.presenterId);
    if (presenter) {
      presenter.currentBalance = roundCoins(presenter.currentBalance + distribution.presenterShare);
      presenter.totalPresenterEarnings = roundCoins(
        presenter.totalPresenterEarnings + distribution.presenterShare
      );
      presenter.status = 'Completed';
    }

    distribution.allocations.forEach((alloc) => {
      const investor = state.participants.find((p) => p.id === alloc.investorId);
      if (investor) {
        investor.currentBalance = roundCoins(investor.currentBalance + alloc.rewardAmount);
        investor.totalRewardsReceived = roundCoins(investor.totalRewardsReceived + alloc.rewardAmount);
      }
    });

    // Mark investments for this presenter as Settled
    state.investments.forEach((inv) => {
      if (inv.presenterId === distribution.presenterId) {
        const match = distribution.allocations.find((a) => a.investorId === inv.investorId);
        inv.status = 'Settled';
        inv.rewardEarned = match ? match.rewardAmount : 0;
      }
    });
  }

  function isParticipantEligible(participant) {
    // Rule 14: Participants who never invest are ineligible for the final Top 10.
    return participant.investmentCount > 0;
  }

  /**
   * Provisional leaderboard sorted by current virtual coin balance.
   * Always marked PROVISIONAL during the live event.
   */
  function getProvisionalLeaderboard(participants) {
    const sorted = [...participants].sort((a, b) => {
      if (b.currentBalance !== a.currentBalance) {
        return b.currentBalance - a.currentBalance;
      }
      return b.investmentCount - a.investmentCount;
    });

    return sorted.map((p, idx) => ({
      rank: idx + 1,
      id: p.id,
      name: p.name,
      currentBalance: p.currentBalance,
      totalInvested: p.totalInvested,
      totalPresenterEarnings: p.totalPresenterEarnings,
      investmentCount: p.investmentCount,
      eligible: isParticipantEligible(p)
    }));
  }

  /**
   * Final Top 10 eligible participants.
   * Only eligible participants (investmentCount > 0) are included.
   * Final score displays as "Pending confirmation" until scoring formula is finalized.
   */
  function getFinalTopTen(participants) {
    const eligibleOnly = participants
      .filter((p) => isParticipantEligible(p))
      .sort((a, b) => {
        if (b.currentBalance !== a.currentBalance) {
          return b.currentBalance - a.currentBalance;
        }
        return b.totalRewardsReceived - a.totalRewardsReceived;
      })
      .slice(0, 10);

    return eligibleOnly.map((p, index) => ({
      rank: index + 1,
      id: p.id,
      name: p.name,
      currentBalance: p.currentBalance,
      investmentCount: p.investmentCount,
      eligible: true,
      finalScoreLabel:
        SCORING_CONFIG.selectedOption === 'PENDING_CONFIRMATION'
          ? 'Pending confirmation'
          : String(p.currentBalance)
    }));
  }

  global.Calculations = {
    SCORING_CONFIG,
    roundCoins,
    calculateDistribution,
    applyInvestmentDebit,
    applyDistributionCredits,
    isParticipantEligible,
    getProvisionalLeaderboard,
    getFinalTopTen
  };
})(window);
