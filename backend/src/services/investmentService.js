'use strict';

const {
  ROLES,
  ACCOUNT_STATUS,
  EVENT_STATUS,
  INVESTMENT_STATUS,
  TRANSACTION_TYPES,
  GAME_RULES
} = require('../config/constants');
const { getPool, withTransaction } = require('../database/pool');
const AppError = require('../utils/AppError');

/**
 * Atomic 16-step Backend Investment Processing Engine.
 * Uses PostgreSQL row-level locks (FOR UPDATE) and UNIQUE constraints to prevent
 * duplicate investments, negative balances, or concurrent overspending.
 */
async function submitInvestment(investorUserId, { presentationId, amount }) {
  try {
    return await withTransaction(async (client) => {
      // 1-2. Verify authenticated active participant
      const { rows: userRows } = await client.query(
        'SELECT id, participant_id, full_name, role, account_status FROM users WHERE id = $1',
        [investorUserId]
      );
      const investor = userRows[0];
      if (!investor || investor.role !== ROLES.PARTICIPANT) {
        throw new AppError('Only active participants can invest.', 403, 'FORBIDDEN');
      }
      if (investor.account_status !== ACCOUNT_STATUS.ACTIVE) {
        throw new AppError('Your participant account is not active.', 403, 'ACCOUNT_INACTIVE');
      }

      // 3. Verify event status and explicit investment-window rules
      const { rows: settingsRows } = await client.query(
        'SELECT * FROM event_settings WHERE id = 1'
      );
      const settings = settingsRows[0];
      if (!settings || settings.event_status !== EVENT_STATUS.LIVE) {
        throw new AppError('Event is not currently live for investments.', 409, 'EVENT_NOT_LIVE');
      }

      // 4-5. Shared lock on presentation allows all concurrent participants to invest simultaneously
      // while blocking admin phase changes mid-transaction; each investor's wallet row is locked FOR UPDATE below.
      const { rows: presRows } = await client.query(
        `SELECT p.*, ps.deadline, (ps.deadline > NOW()) AS "deadlineOpen",
                pres.participant_id AS "presenterParticipantId", pres.full_name AS "presenterName"
         FROM presentations p
         JOIN users pres ON pres.id = p.presenter_id
         LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
         WHERE p.id = $1
         FOR SHARE OF p`,
        [presentationId]
      );
      const pres = presRows[0];
      if (!pres) {
        throw new AppError('Presentation not found.', 404, 'PRESENTATION_NOT_FOUND');
      }

      const phaseAllowed =
        (pres.status === 'ACTIVE' && settings.invest_open_during_active && pres.deadlineOpen) ||
        (pres.status === 'UNDERSTANDING' && settings.invest_open_during_understanding && pres.deadlineOpen);

      if (!phaseAllowed) {
        throw new AppError(
          `Investments are closed for this presentation (current phase: ${pres.status}).`,
          409,
          'INVESTMENT_WINDOW_CLOSED'
        );
      }

      // 6. Prohibit self-investment
      if (pres.presenter_id === investorUserId) {
        throw new AppError('Participants cannot invest in their own presentation.', 403, 'SELF_INVESTMENT_FORBIDDEN');
      }

      // 7-9. Whole number & minimum enforcement (defense in depth alongside validator)
      const minInvestment = Math.max(GAME_RULES.MIN_INVESTMENT, Number(settings.min_investment || GAME_RULES.MIN_INVESTMENT));
      if (!Number.isInteger(amount) || amount < minInvestment) {
        throw new AppError(
          `Investment must be a whole number of at least ${minInvestment} coins.`,
          400,
          'INVALID_AMOUNT'
        );
      }

      // 10. Lock participant's wallet row & verify balance
      const { rows: walletRows } = await client.query(
        'SELECT id, initial_balance, current_balance FROM wallets WHERE user_id = $1 FOR UPDATE',
        [investorUserId]
      );
      const wallet = walletRows[0];
      if (!wallet) {
        throw new AppError('Participant wallet not initialized.', 500, 'WALLET_MISSING');
      }
      if (wallet.current_balance < amount) {
        throw new AppError(
          `Insufficient balance. Available: ${wallet.current_balance} coins.`,
          400,
          'INSUFFICIENT_BALANCE'
        );
      }

      // 11. Check duplicate investment in presentation or presenter
      const { rows: existingInv } = await client.query(
        `SELECT id FROM investments
         WHERE participant_id = $1 AND (presentation_id = $2 OR presenter_id = $3)
         LIMIT 1`,
        [investorUserId, presentationId, pres.presenter_id]
      );
      if (existingInv.length > 0) {
        throw new AppError(
          'You have already invested in this presenter. Multiple investments per presenter are prohibited.',
          409,
          'DUPLICATE_INVESTMENT'
        );
      }

      // 12. Deduct wallet balance atomically
      const balanceBefore = wallet.current_balance;
      const balanceAfter = balanceBefore - amount;
      await client.query(
        `UPDATE wallets
         SET current_balance = $1, updated_at = NOW()
         WHERE id = $2`,
        [balanceAfter, wallet.id]
      );

      // 13. Insert immutable investment record
      const { rows: invInsert } = await client.query(
        `INSERT INTO investments (participant_id, presentation_id, presenter_id, amount, status)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, amount, status, created_at AS "createdAt"`,
        [investorUserId, presentationId, pres.presenter_id, amount, INVESTMENT_STATUS.CONFIRMED]
      );
      const investment = invInsert[0];

      // 14. Insert wallet transaction ledger record
      await client.query(
        `INSERT INTO wallet_transactions
           (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
         VALUES ($1, $2, $3, $4, $5, 'INVESTMENT', $6, $7)`,
        [
          wallet.id,
          TRANSACTION_TYPES.INVESTMENT_DEBIT,
          amount,
          balanceBefore,
          balanceAfter,
          investment.id,
          `Invested in ${pres.presenterParticipantId} (${pres.title})`
        ]
      );

      // Fetch aggregate pool stats for admin real-time dashboard
      const { rows: poolStats } = await client.query(
        `SELECT COALESCE(SUM(amount), 0)::INTEGER AS "totalInvested", COUNT(*)::INTEGER AS "investorCount"
         FROM investments
         WHERE presentation_id = $1`,
        [presentationId]
      );

      return {
        investment: {
          id: investment.id,
          presentationId,
          presentationTitle: pres.title,
          presenterUserId: pres.presenter_id,
          presenterParticipantId: pres.presenterParticipantId,
          presenterName: pres.presenterName,
          investorUserId,
          investorParticipantId: investor.participant_id,
          investorName: investor.full_name,
          amount: investment.amount,
          status: investment.status,
          createdAt: investment.createdAt
        },
        wallet: {
          initialBalance: wallet.initial_balance,
          currentBalance: balanceAfter
        },
        presentationPool: poolStats[0]
      };
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError(
        'Duplicate investment rejected. You can invest only once per presenter.',
        409,
        'DUPLICATE_INVESTMENT'
      );
    }
    if (err.code === '23514') {
      throw new AppError('Investment violates wallet or game constraints.', 400, 'CONSTRAINT_VIOLATION');
    }
    throw err;
  }
}

async function listParticipantInvestments(userId) {
  const { rows } = await getPool().query(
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
  );
  return rows;
}

async function listAdminInvestments({ presentationId = null, search = '' } = {}) {
  const conditions = [];
  const params = [];

  if (presentationId) {
    params.push(Number(presentationId));
    conditions.push(`i.presentation_id = $${params.length}`);
  }
  if (search && search.trim()) {
    params.push(`%${search.trim()}%`);
    const idx = params.length;
    conditions.push(
      `(inv.participant_id ILIKE $${idx} OR inv.full_name ILIKE $${idx} OR pres.participant_id ILIKE $${idx} OR pres.full_name ILIKE $${idx})`
    );
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await getPool().query(
    `SELECT
       i.id,
       i.presentation_id AS "presentationId",
       p.title AS "presentationTitle",
       inv.participant_id AS "investorParticipantId",
       inv.full_name AS "investorName",
       pres.participant_id AS "presenterParticipantId",
       pres.full_name AS "presenterName",
       i.amount,
       i.status,
       i.reward_amount AS "rewardAmount",
       i.created_at AS "createdAt"
     FROM investments i
     JOIN presentations p ON p.id = i.presentation_id
     JOIN users inv ON inv.id = i.participant_id
     JOIN users pres ON pres.id = i.presenter_id
     ${whereClause}
     ORDER BY i.created_at DESC, i.id DESC
     LIMIT 300`,
    params
  );

  return rows;
}

module.exports = {
  submitInvestment,
  listParticipantInvestments,
  listAdminInvestments
};
