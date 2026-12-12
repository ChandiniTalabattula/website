'use strict';

/**
 * Real PostgreSQL Integration Test Suite.
 * Requires a running PostgreSQL database configured in .env (or PG* / DATABASE_URL env vars).
 * Run with: npm run test:db
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';

const { getPool, closePool } = require('../src/database/pool');
const { runMigrations } = require('../src/database/migrate');
const authService = require('../src/services/authService');
const participantService = require('../src/services/participantService');
const presentationService = require('../src/services/presentationService');
const investmentService = require('../src/services/investmentService');
const rankingService = require('../src/services/rankingService');
const { ROLES, ACCOUNT_STATUS, GAME_RULES } = require('../src/config/constants');

let dbAvailable = false;

test.before(async () => {
  try {
    await getPool().query('SELECT 1');
    await runMigrations();
    dbAvailable = true;
  } catch (err) {
    console.warn(`[dbIntegration] PostgreSQL not reachable (${err.message}). Skipping live DB integration suite.`);
    dbAvailable = false;
  }
});

test.after(async () => {
  await closePool();
});

async function resetTablesForIntegrationTest() {
  const pool = getPool();
  await pool.query(`
    TRUNCATE TABLE
      audit_logs,
      results,
      presentation_distributions,
      wallet_transactions,
      investments,
      presentation_sessions,
      presentations,
      wallets,
      participant_profiles,
      users
    RESTART IDENTITY CASCADE
  `);
  await pool.query(`
    UPDATE event_settings
    SET event_status = 'UPCOMING',
        active_presentation_id = NULL,
        final_results_published = FALSE,
        final_results_published_at = NULL,
        final_results_published_by = NULL,
        auto_approve_registration = FALSE
    WHERE id = 1
  `);
}

test('PostgreSQL end-to-end: admins, activation, concurrency-safe investments, 75/25 settlement, and Top 10', async (t) => {
  if (!dbAvailable) {
    t.skip('PostgreSQL is not installed/running on this host.');
    return;
  }

  await resetTablesForIntegrationTest();
  const pool = getPool();

  // 1. Fixed max 2 admins trigger
  const adminHash = await bcrypt.hash('AdminSecret!23', 4);
  const { rows: admin1Rows } = await pool.query(
    `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
     VALUES (NULL, 'Admin One', 'a1@test.local', $1, $2, $3) RETURNING id`,
    [adminHash, ROLES.ADMIN, ACCOUNT_STATUS.ACTIVE]
  );
  const adminId = admin1Rows[0].id;

  await pool.query(
    `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
     VALUES (NULL, 'Admin Two', 'a2@test.local', $1, $2, $3)`,
    [adminHash, ROLES.ADMIN, ACCOUNT_STATUS.ACTIVE]
  );

  await assert.rejects(
    () =>
      pool.query(
        `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
         VALUES (NULL, 'Admin Three', 'a3@test.local', $1, $2, $3)`,
        [adminHash, ROLES.ADMIN, ACCOUNT_STATUS.ACTIVE]
      ),
    /Maximum of 2 administrator accounts/
  );

  // 2. Self-registration pending -> login blocked -> admin activation grants 1,000 coins
  const reg1 = await authService.registerParticipant({
    fullName: 'Presenter P01',
    participantId: 'P001',
    email: 'p1@test.local',
    password: 'Password123',
    department: 'CS',
    collegeRollNo: '101',
    phone: ''
  });
  assert.equal(reg1.pendingApproval, true);
  assert.equal(reg1.user.currentBalance, 0);

  await assert.rejects(
    () => authService.loginParticipant({ identifier: 'P001', password: 'Password123' }),
    /awaiting administrator approval/
  );

  const activated1 = await participantService.updateParticipantAccountStatus(adminId, reg1.user.id, {
    accountStatus: 'ACTIVE',
    reason: 'Approved'
  });
  assert.equal(activated1.currentBalance, GAME_RULES.STARTING_COINS);

  const p2 = await participantService.createParticipantByAdmin(adminId, {
    fullName: 'Investor P02',
    participantId: 'P002',
    email: 'p2@test.local',
    password: 'Password123',
    department: 'EC',
    collegeRollNo: '102',
    phone: '',
    activateImmediately: true
  });
  const p3 = await participantService.createParticipantByAdmin(adminId, {
    fullName: 'Investor P03',
    participantId: 'P003',
    email: 'p3@test.local',
    password: 'Password123',
    department: 'IT',
    collegeRollNo: '103',
    phone: '',
    activateImmediately: true
  });

  // 3. Sequential presentations + single active enforcement
  const pres1 = await presentationService.createPresentation(adminId, {
    presenterId: reg1.user.id,
    title: 'Pitch One',
    description: 'First pitch',
    presentationOrder: 1,
    durationSeconds: 120,
    understandingPeriodSeconds: 30
  });
  const pres2 = await presentationService.createPresentation(adminId, {
    presenterId: p2.id,
    title: 'Pitch Two',
    description: 'Second pitch',
    presentationOrder: 2,
    durationSeconds: 120,
    understandingPeriodSeconds: 30
  });

  await assert.rejects(
    () => presentationService.startPresentation(adminId, pres2.id),
    /Sequential order enforced/
  );

  await presentationService.startPresentation(adminId, pres1.id);

  // 4. Self-investment & duplicate & concurrent overspending protection
  await assert.rejects(
    () => investmentService.submitInvestment(reg1.user.id, { presentationId: pres1.id, amount: 100 }),
    /own presentation/
  );

  // Fire two concurrent 600-coin requests from the SAME participant (balance 1000 -> only 1 can succeed!)
  const concurrentResults = await Promise.allSettled([
    investmentService.submitInvestment(p2.id, { presentationId: pres1.id, amount: 600 }),
    investmentService.submitInvestment(p2.id, { presentationId: pres1.id, amount: 600 })
  ]);
  const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled');
  const rejected = concurrentResults.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);

  await investmentService.submitInvestment(p3.id, { presentationId: pres1.id, amount: 400 });

  // 5. Pause/resume, close, settle 75/25, complete pres2, and publish Top 10
  await presentationService.pausePresentation(adminId, pres1.id);
  await assert.rejects(
    () => investmentService.submitInvestment(p3.id, { presentationId: pres1.id, amount: 100 }),
    /PAUSED/
  );
  await presentationService.resumePresentation(adminId, pres1.id);
  await presentationService.endPresentationAndCloseInvestments(adminId, pres1.id);

  // Total pool = 600 + 400 = 1000 => P001 +750 (1750), P002 +150 (550), P003 +100 (700)
  const settled1 = await presentationService.completeAndSettlePresentation(adminId, pres1.id);
  assert.equal(settled1.distribution.presenterShare, 750);

  // Cannot publish final Top 10 before pres2 completes
  await assert.rejects(() => rankingService.publishFinalResults(adminId), /remain incomplete/);

  await presentationService.startPresentation(adminId, pres2.id);
  await presentationService.endPresentationAndCloseInvestments(adminId, pres2.id);
  await presentationService.completeAndSettlePresentation(adminId, pres2.id);

  const published = await rankingService.publishFinalResults(adminId);
  assert.equal(published.published, true);
  // Only P002 and P003 invested (P001 never invested, so P001 is excluded despite 1750 balance!)
  assert.deepEqual(
    published.topTen.map((r) => r.participantId),
    ['P003', 'P002']
  );

  // Duplicate publication rejected
  await assert.rejects(() => rankingService.publishFinalResults(adminId), /already been published/);
});
