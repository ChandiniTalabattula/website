'use strict';

const { getPool } = require('../database/pool');
const AppError = require('../utils/AppError');

async function getWalletSummary(userId) {
  const pool = getPool();
  const { rows: walletRows } = await pool.query(
    `SELECT
       w.id,
       w.user_id AS "userId",
       w.initial_balance AS "initialBalance",
       w.current_balance AS "currentBalance",
       w.updated_at AS "updatedAt"
     FROM wallets w
     WHERE w.user_id = $1`,
    [userId]
  );

  if (!walletRows[0]) {
    throw new AppError('Wallet not found.', 404, 'WALLET_NOT_FOUND');
  }

  const { rows: transactions } = await pool.query(
    `SELECT
       id,
       transaction_type AS "transactionType",
       amount,
       balance_before AS "balanceBefore",
       balance_after AS "balanceAfter",
       reference_type AS "referenceType",
       reference_id AS "referenceId",
       description,
       created_at AS "createdAt"
     FROM wallet_transactions
     WHERE wallet_id = $1
     ORDER BY created_at DESC, id DESC`,
    [walletRows[0].id]
  );

  return {
    wallet: walletRows[0],
    transactions
  };
}

module.exports = {
  getWalletSummary
};
