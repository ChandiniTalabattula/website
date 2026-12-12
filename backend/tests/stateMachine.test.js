'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PRESENTATION_STATUS } = require('../src/config/constants');
const { canTransition } = require('../src/services/presentationService');
const { isInvestmentAllowedForPhase, computeRemainingSeconds } = require('../src/services/eventService');

test('presentation state machine enforces valid sequential transitions', () => {
  assert.equal(canTransition(PRESENTATION_STATUS.WAITING, 'START'), true);
  assert.equal(canTransition(PRESENTATION_STATUS.WAITING, 'PAUSE'), false);
  assert.equal(canTransition(PRESENTATION_STATUS.WAITING, 'COMPLETE_SETTLE'), false);

  assert.equal(canTransition(PRESENTATION_STATUS.ACTIVE, 'PAUSE'), true);
  assert.equal(canTransition(PRESENTATION_STATUS.ACTIVE, 'START_UNDERSTANDING'), true);
  assert.equal(canTransition(PRESENTATION_STATUS.ACTIVE, 'CLOSE_INVESTMENTS'), true);
  assert.equal(canTransition(PRESENTATION_STATUS.ACTIVE, 'COMPLETE_SETTLE'), false);

  assert.equal(canTransition(PRESENTATION_STATUS.PAUSED, 'RESUME'), true);
  assert.equal(canTransition(PRESENTATION_STATUS.PAUSED, 'START'), false);

  assert.equal(canTransition(PRESENTATION_STATUS.UNDERSTANDING, 'CLOSE_INVESTMENTS'), true);
  assert.equal(canTransition(PRESENTATION_STATUS.INVESTMENT_CLOSED, 'COMPLETE_SETTLE'), true);
  assert.equal(canTransition(PRESENTATION_STATUS.COMPLETED, 'START'), false);
});

test('investment eligibility honors explicit phase config and authoritative deadline', () => {
  const settings = { investOpenDuringActive: true, investOpenDuringUnderstanding: true };
  const now = 1700000000000;

  assert.equal(
    isInvestmentAllowedForPhase(
      { status: 'ACTIVE', deadline: new Date(now + 15000).toISOString() },
      settings,
      now
    ),
    true
  );

  // Expired deadline blocks investments even before background tick transitions row
  assert.equal(
    isInvestmentAllowedForPhase(
      { status: 'ACTIVE', deadline: new Date(now - 500).toISOString() },
      settings,
      now
    ),
    false
  );

  assert.equal(
    isInvestmentAllowedForPhase(
      { status: 'UNDERSTANDING', deadline: new Date(now + 10000).toISOString() },
      settings,
      now
    ),
    true
  );

  assert.equal(
    isInvestmentAllowedForPhase(
      { status: 'PAUSED', deadline: null },
      settings,
      now
    ),
    false
  );

  assert.equal(
    computeRemainingSeconds({ status: 'PAUSED', remainingSecondsWhenPaused: 42 }, now),
    42
  );
  assert.equal(
    computeRemainingSeconds({ status: 'ACTIVE', deadline: new Date(now + 9500).toISOString() }, now),
    10
  );
});
