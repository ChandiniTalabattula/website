'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateTeamEnter } = require('../src/validators/authValidator');
const { computeReserveCap } = require('../src/services/gameService');
const { computeFinalTopTen } = require('../src/services/rankingService');

test('validateTeamEnter validates team name and two distinct JNTU numbers', () => {
  const valid = validateTeamEnter({
    teamName: '  Prime Movers  ',
    jntu1: '24k41a0501',
    jntu2: '24k41a0502'
  });
  assert.deepEqual(valid, {
    teamName: 'Prime Movers',
    jntu1: '24K41A0501',
    jntu2: '24K41A0502'
  });

  assert.throws(
    () => validateTeamEnter({ teamName: 'Prime', jntu1: '24K41A0501', jntu2: '24K41A0501' }),
    /must be different/
  );
  assert.throws(
    () => validateTeamEnter({ teamName: 'Prime', jntu1: '123', jntu2: '24K41A0502' }),
    /8–12/
  );
});

test('computeReserveCap protects minimum coins required to back remaining teams', () => {
  // Balance 1000, min 100, minTeams 4:
  // 1st bid (investedCount = 0): must reserve 3 * 100 = 300 => cap = 700
  assert.equal(computeReserveCap(1000, 0, 100, 4), 700);
  // 2nd bid (investedCount = 1, balance = 700): reserve 2 * 100 = 200 => cap = 500
  assert.equal(computeReserveCap(700, 1, 100, 4), 500);
  // 3rd bid (investedCount = 2, balance = 400): reserve 1 * 100 = 100 => cap = 300
  assert.equal(computeReserveCap(400, 2, 100, 4), 300);
  // 4th bid (investedCount = 3, balance = 300): reserve 0 => cap = 300
  assert.equal(computeReserveCap(300, 3, 100, 4), 300);
});

test('computeFinalTopTen excludes teams backing fewer than minTeamsRequired (4)', () => {
  const teams = [
    { userId: 1, participantId: 'T01', fullName: 'Only 3 Bids', accountStatus: 'ACTIVE', remainingBalance: 1500, totalInvested: 300, investmentCount: 3 },
    { userId: 2, participantId: 'T02', fullName: '4 Bids High', accountStatus: 'ACTIVE', remainingBalance: 1100, totalInvested: 400, investmentCount: 4 },
    { userId: 3, participantId: 'T03', fullName: '4 Bids Low', accountStatus: 'ACTIVE', remainingBalance: 900, totalInvested: 400, investmentCount: 4 }
  ];

  const topTen = computeFinalTopTen(teams, 4);
  assert.deepEqual(
    topTen.map((t) => t.participantId),
    ['T02', 'T03']
  );
});
