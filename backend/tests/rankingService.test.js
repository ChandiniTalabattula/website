'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeFinalTopTen } = require('../src/services/rankingService');

test('ranks by remaining balance DESC, breaking ties by total investment DESC', () => {
  const stats = [
    { userId: 3, participantId: 'P003', fullName: 'Participant C', accountStatus: 'ACTIVE', remainingBalance: 700, totalInvested: 400, investmentCount: 2 },
    { userId: 2, participantId: 'P002', fullName: 'Participant B', accountStatus: 'ACTIVE', remainingBalance: 800, totalInvested: 200, investmentCount: 1 },
    { userId: 1, participantId: 'P001', fullName: 'Participant A', accountStatus: 'ACTIVE', remainingBalance: 800, totalInvested: 300, investmentCount: 2 }
  ];

  const ranked = computeFinalTopTen(stats);
  assert.deepEqual(
    ranked.map((r) => ({ rank: r.rank, id: r.participantId })),
    [
      { rank: 1, id: 'P001' },
      { rank: 2, id: 'P002' },
      { rank: 3, id: 'P003' }
    ]
  );
});

test('assigns equal competition ranks (1, 2, 3, 3, 5) on complete ties', () => {
  const stats = [
    { userId: 1, participantId: 'P001', fullName: 'One', accountStatus: 'ACTIVE', remainingBalance: 1200, totalInvested: 300, investmentCount: 2 },
    { userId: 2, participantId: 'P002', fullName: 'Two', accountStatus: 'ACTIVE', remainingBalance: 1100, totalInvested: 300, investmentCount: 2 },
    { userId: 3, participantId: 'P003', fullName: 'Three A', accountStatus: 'ACTIVE', remainingBalance: 900, totalInvested: 200, investmentCount: 1 },
    { userId: 4, participantId: 'P004', fullName: 'Three B', accountStatus: 'ACTIVE', remainingBalance: 900, totalInvested: 200, investmentCount: 2 },
    { userId: 5, participantId: 'P005', fullName: 'Five', accountStatus: 'ACTIVE', remainingBalance: 850, totalInvested: 500, investmentCount: 3 }
  ];

  const ranked = computeFinalTopTen(stats);
  assert.deepEqual(
    ranked.map((r) => ({ rank: r.rank, id: r.participantId })),
    [
      { rank: 1, id: 'P001' },
      { rank: 2, id: 'P002' },
      { rank: 3, id: 'P003' },
      { rank: 3, id: 'P004' },
      { rank: 5, id: 'P005' }
    ]
  );
});

test('excludes participants who never invested even with higher balance, and caps at Top 10', () => {
  const stats = [
    { userId: 99, participantId: 'P099', fullName: 'Never Invested', accountStatus: 'ACTIVE', remainingBalance: 1000, totalInvested: 0, investmentCount: 0 },
    { userId: 98, participantId: 'P098', fullName: 'Deactivated', accountStatus: 'DEACTIVATED', remainingBalance: 1500, totalInvested: 200, investmentCount: 1 }
  ];

  for (let i = 1; i <= 12; i += 1) {
    stats.push({
      userId: i,
      participantId: `P${String(i).padStart(3, '0')}`,
      fullName: `Investor ${i}`,
      accountStatus: 'ACTIVE',
      remainingBalance: 950 - i * 10,
      totalInvested: 100 + i * 10,
      investmentCount: 1
    });
  }

  const ranked = computeFinalTopTen(stats);
  assert.equal(ranked.length, 10);
  assert.equal(ranked.some((r) => r.participantId === 'P099'), false);
  assert.equal(ranked.some((r) => r.participantId === 'P098'), false);
  assert.equal(ranked[0].participantId, 'P001');
  assert.equal(ranked[9].participantId, 'P010');
});
