'use strict';

const bcrypt = require('bcryptjs');
const { env } = require('../config/env');
const { ROLES, ACCOUNT_STATUS, GAME_RULES, TRANSACTION_TYPES } = require('../config/constants');
const { getPool, withTransaction } = require('../database/pool');
const AppError = require('../utils/AppError');
const { recordAuditLog } = require('./auditService');
const { getSafeUserById } = require('./authService');
const { getPublicEventSnapshot } = require('./eventService');

function getBcryptRounds() {
  return env.isTest ? 4 : 10;
}

async function getParticipantDashboard(userId) {
  const pool = getPool();
  const [user, snapshot, { rows: investments }, { rows: transactions }, { rows: statsRows }] = await Promise.all([
    getSafeUserById(userId, pool),
    getPublicEventSnapshot(),
    pool.query(
      `SELECT
         i.id,
         i.presentation_id AS "presentationId",
         p.title AS "presentationTitle",
         p.presentation_order AS "presentationOrder",
         u.participant_id AS "presenterParticipantId",
         u.full_name AS "presenterName",
         i.amount,
         i.status,
         i.reward_amount AS "rewardAmount",
         i.created_at AS "createdAt"
       FROM investments i
       JOIN presentations p ON p.id = i.presentation_id
       JOIN users u ON u.id = i.presenter_id
       WHERE i.participant_id = $1
       ORDER BY i.created_at DESC, i.id DESC`,
      [userId]
    ),
    pool.query(
      `SELECT
         wt.id,
         wt.transaction_type AS "transactionType",
         wt.amount,
         wt.balance_before AS "balanceBefore",
         wt.balance_after AS "balanceAfter",
         wt.description,
         wt.created_at AS "createdAt"
       FROM wallet_transactions wt
       JOIN wallets w ON w.id = wt.wallet_id
       WHERE w.user_id = $1
       ORDER BY wt.created_at DESC, wt.id DESC
       LIMIT 100`,
      [userId]
    ),
    pool.query(
      `SELECT
         COALESCE(SUM(amount), 0)::INTEGER AS "totalInvested",
         COALESCE(SUM(reward_amount), 0)::INTEGER AS "totalRewards",
         COUNT(*)::INTEGER AS "investmentCount"
       FROM investments
       WHERE participant_id = $1`,
      [userId]
    )
  ]);

  if (!user) {
    throw new AppError('Participant not found.', 404, 'NOT_FOUND');
  }

  let alreadyInvestedInCurrent = null;
  if (snapshot.currentPresentation) {
    alreadyInvestedInCurrent =
      investments.find((inv) => inv.presentationId === snapshot.currentPresentation.id) || null;
  }

  return {
    user,
    wallet: {
      initialBalance: user.initialBalance,
      currentBalance: user.currentBalance,
      totalInvested: statsRows[0].totalInvested,
      totalRewards: statsRows[0].totalRewards,
      investmentCount: statsRows[0].investmentCount,
      eligibleForTop10: statsRows[0].investmentCount > 0
    },
    event: snapshot,
    alreadyInvestedInCurrent,
    investments,
    transactions
  };
}

async function listParticipants({ search = '', status = 'ALL' } = {}) {
  const pool = getPool();
  const conditions = [`u.role = 'PARTICIPANT'`];
  const params = [];

  if (search && search.trim()) {
    params.push(`%${search.trim()}%`);
    const idx = params.length;
    conditions.push(`(u.participant_id ILIKE $${idx} OR u.full_name ILIKE $${idx} OR u.email ILIKE $${idx})`);
  }

  if (status && status !== 'ALL') {
    params.push(status.toUpperCase());
    conditions.push(`u.account_status = $${params.length}`);
  }

  const sql = `
    SELECT
      u.id,
      u.participant_id AS "participantId",
      u.full_name AS "fullName",
      u.email,
      u.account_status AS "accountStatus",
      u.created_at AS "createdAt",
      COALESCE(w.initial_balance, 0) AS "initialBalance",
      COALESCE(w.current_balance, 0) AS "currentBalance",
      COALESCE(pp.department, '') AS "department",
      COALESCE(pp.college_roll_no, '') AS "collegeRollNo",
      COALESCE(pp.registration_source, 'SELF') AS "registrationSource",
      COALESCE(inv.total_invested, 0)::INTEGER AS "totalInvested",
      COALESCE(inv.investment_count, 0)::INTEGER AS "investmentCount",
      COALESCE(pres.presenter_earnings, 0)::INTEGER AS "presenterEarnings"
    FROM users u
    LEFT JOIN wallets w ON w.user_id = u.id
    LEFT JOIN participant_profiles pp ON pp.user_id = u.id
    LEFT JOIN (
      SELECT participant_id, SUM(amount) AS total_invested, COUNT(*) AS investment_count
      FROM investments
      GROUP BY participant_id
    ) inv ON inv.participant_id = u.id
    LEFT JOIN (
      SELECT presenter_id, SUM(presenter_share) AS presenter_earnings
      FROM presentation_distributions
      GROUP BY presenter_id
    ) pres ON pres.presenter_id = u.id
    WHERE ${conditions.join(' AND ')}
    ORDER BY u.created_at DESC, u.id DESC
  `;

  const { rows } = await pool.query(sql, params);
  return rows;
}

async function createParticipantByAdmin(adminUserId, input) {
  const passwordHash = await bcrypt.hash(input.password, getBcryptRounds());
  const accountStatus = input.activateImmediately ? ACCOUNT_STATUS.ACTIVE : ACCOUNT_STATUS.PENDING;
  const initialCoins = input.activateImmediately ? GAME_RULES.STARTING_COINS : 0;

  try {
    return await withTransaction(async (client) => {
      const { rows: dupRows } = await client.query(
        `SELECT id, participant_id, email
         FROM users
         WHERE UPPER(participant_id) = UPPER($1) OR LOWER(email) = LOWER($2)
         LIMIT 1`,
        [input.participantId, input.email]
      );

      if (dupRows.length > 0) {
        const dup = dupRows[0];
        if (dup.participant_id && dup.participant_id.toUpperCase() === input.participantId) {
          throw new AppError('This Participant ID is already registered.', 409, 'DUPLICATE_PARTICIPANT_ID');
        }
        throw new AppError('This email address is already registered.', 409, 'DUPLICATE_EMAIL');
      }

      const { rows: userRows } = await client.query(
        `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [input.participantId, input.fullName, input.email, passwordHash, ROLES.PARTICIPANT, accountStatus]
      );
      const userId = userRows[0].id;

      await client.query(
        `INSERT INTO participant_profiles (user_id, department, college_roll_no, phone, registration_source, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, 'ADMIN', $5, $6)`,
        [
          userId,
          input.department,
          input.collegeRollNo,
          input.phone,
          input.activateImmediately ? adminUserId : null,
          input.activateImmediately ? new Date() : null
        ]
      );

      const { rows: walletRows } = await client.query(
        `INSERT INTO wallets (user_id, initial_balance, current_balance)
         VALUES ($1, $2, $2)
         RETURNING id`,
        [userId, initialCoins]
      );

      if (input.activateImmediately) {
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
           VALUES ($1, $2, $3, 0, $3, 'REGISTRATION', $4, 'Initial starting virtual coins (admin created)')`,
          [walletRows[0].id, TRANSACTION_TYPES.INITIAL_GRANT, GAME_RULES.STARTING_COINS, userId]
        );
      }

      await recordAuditLog(client, {
        administratorId: adminUserId,
        action: 'CREATE_PARTICIPANT',
        entityType: 'USER',
        entityId: userId,
        details: {
          participantId: input.participantId,
          accountStatus
        }
      });

      return getSafeUserById(userId, client);
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError('Participant ID or email is already registered.', 409, 'DUPLICATE_ACCOUNT');
    }
    throw err;
  }
}

async function updateParticipantAccountStatus(adminUserId, targetUserId, { accountStatus, reason }) {
  return withTransaction(async (client) => {
    const { rows: userRows } = await client.query(
      'SELECT id, participant_id, role, account_status FROM users WHERE id = $1 FOR UPDATE',
      [targetUserId]
    );
    const target = userRows[0];
    if (!target || target.role !== ROLES.PARTICIPANT) {
      throw new AppError('Participant not found.', 404, 'NOT_FOUND');
    }

    const { rows: walletRows } = await client.query(
      'SELECT id, initial_balance, current_balance FROM wallets WHERE user_id = $1 FOR UPDATE',
      [targetUserId]
    );
    const wallet = walletRows[0];

    let grantedInitialCoins = false;
    if (accountStatus === ACCOUNT_STATUS.ACTIVE && wallet && wallet.initial_balance === 0) {
      await client.query(
        `UPDATE wallets
         SET initial_balance = $1, current_balance = $1, updated_at = NOW()
         WHERE id = $2`,
        [GAME_RULES.STARTING_COINS, wallet.id]
      );
      await client.query(
        `INSERT INTO wallet_transactions
           (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
         VALUES ($1, $2, $3, 0, $3, 'REGISTRATION', $4, 'Initial 1,000 coins granted on account activation')`,
        [wallet.id, TRANSACTION_TYPES.INITIAL_GRANT, GAME_RULES.STARTING_COINS, targetUserId]
      );
      await client.query(
        `UPDATE participant_profiles
         SET approved_by = $1, approved_at = NOW(), updated_at = NOW()
         WHERE user_id = $2`,
        [adminUserId, targetUserId]
      );
      grantedInitialCoins = true;
    }

    await client.query(
      `UPDATE users
       SET account_status = $1, updated_at = NOW()
       WHERE id = $2`,
      [accountStatus, targetUserId]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: accountStatus === ACCOUNT_STATUS.ACTIVE ? 'ACTIVATE_PARTICIPANT' : 'DEACTIVATE_PARTICIPANT',
      entityType: 'USER',
      entityId: targetUserId,
      details: {
        participantId: target.participant_id,
        previousStatus: target.account_status,
        newStatus: accountStatus,
        grantedInitialCoins,
        reason
      }
    });

    return getSafeUserById(targetUserId, client);
  });
}

async function approveAllPendingParticipants(adminUserId) {
  return withTransaction(async (client) => {
    const { rows: pendingUsers } = await client.query(
      `SELECT u.id, u.participant_id, w.id AS wallet_id, w.initial_balance
       FROM users u
       JOIN wallets w ON w.user_id = u.id
       WHERE u.role = 'PARTICIPANT' AND u.account_status = 'PENDING'
       ORDER BY u.id ASC
       FOR UPDATE OF u, w`
    );

    let approvedCount = 0;
    for (const row of pendingUsers) {
      await client.query(
        `UPDATE users SET account_status = 'ACTIVE', updated_at = NOW() WHERE id = $1`,
        [row.id]
      );
      await client.query(
        `UPDATE participant_profiles SET approved_by = $1, approved_at = NOW(), updated_at = NOW() WHERE user_id = $2`,
        [adminUserId, row.id]
      );

      if (row.initial_balance === 0) {
        await client.query(
          `UPDATE wallets SET initial_balance = $1, current_balance = $1, updated_at = NOW() WHERE id = $2`,
          [GAME_RULES.STARTING_COINS, row.wallet_id]
        );
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
           VALUES ($1, $2, $3, 0, $3, 'REGISTRATION', $4, 'Initial 1,000 coins granted on bulk activation')`,
          [row.wallet_id, TRANSACTION_TYPES.INITIAL_GRANT, GAME_RULES.STARTING_COINS, row.id]
        );
      }
      approvedCount += 1;
    }

    if (approvedCount > 0) {
      await recordAuditLog(client, {
        administratorId: adminUserId,
        action: 'BULK_APPROVE_PARTICIPANTS',
        entityType: 'USER',
        entityId: 'BULK',
        details: { approvedCount }
      });
    }

    return { approvedCount };
  });
}

async function getParticipantProfileDetail(userId) {
  const pool = getPool();
  const user = await getSafeUserById(userId, pool);
  if (!user || user.role !== ROLES.PARTICIPANT) {
    throw new AppError('Participant not found.', 404, 'NOT_FOUND');
  }

  const [{ rows: investments }, { rows: transactions }] = await Promise.all([
    pool.query(
      `SELECT i.id, i.amount, i.status, i.reward_amount AS "rewardAmount", i.created_at AS "createdAt",
              p.title AS "presentationTitle", u.participant_id AS "presenterParticipantId", u.full_name AS "presenterName"
       FROM investments i
       JOIN presentations p ON p.id = i.presentation_id
       JOIN users u ON u.id = i.presenter_id
       WHERE i.participant_id = $1
       ORDER BY i.created_at DESC`,
      [userId]
    ),
    pool.query(
      `SELECT wt.id, wt.transaction_type AS "transactionType", wt.amount,
              wt.balance_before AS "balanceBefore", wt.balance_after AS "balanceAfter",
              wt.description, wt.created_at AS "createdAt"
       FROM wallet_transactions wt
       JOIN wallets w ON w.id = wt.wallet_id
       WHERE w.user_id = $1
       ORDER BY wt.created_at DESC
       LIMIT 50`,
      [userId]
    )
  ]);

  return { user, investments, transactions };
}

module.exports = {
  getParticipantDashboard,
  listParticipants,
  createParticipantByAdmin,
  updateParticipantAccountStatus,
  approveAllPendingParticipants,
  getParticipantProfileDetail
};
