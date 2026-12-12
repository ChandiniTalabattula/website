'use strict';

const AppError = require('../utils/AppError');
const { GAME_RULES } = require('../config/constants');

function parseStrictWholeCoins(rawAmount) {
  if (typeof rawAmount === 'number') {
    if (!Number.isFinite(rawAmount) || !Number.isInteger(rawAmount)) {
      throw new AppError('Fractional investments are prohibited. Enter a whole number of coins.', 400, 'FRACTIONAL_AMOUNT');
    }
    return rawAmount;
  }

  if (typeof rawAmount === 'string') {
    const trimmed = rawAmount.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new AppError('Investment amount must be a positive whole number (no decimals).', 400, 'INVALID_AMOUNT');
    }
    return Number.parseInt(trimmed, 10);
  }

  throw new AppError('Investment amount must be a positive whole number.', 400, 'INVALID_AMOUNT');
}

function validateSubmitInvestment(body) {
  const rawPresId = body.presentationId;
  const presentationId = typeof rawPresId === 'number' ? rawPresId : Number(String(rawPresId || '').trim());
  if (!Number.isInteger(presentationId) || presentationId <= 0) {
    throw new AppError('A valid active presentationId is required.', 400, 'VALIDATION_ERROR');
  }

  const amount = parseStrictWholeCoins(body.amount);
  if (amount < GAME_RULES.MIN_INVESTMENT) {
    throw new AppError(
      `Minimum investment is ${GAME_RULES.MIN_INVESTMENT} virtual coins.`,
      400,
      'BELOW_MINIMUM_INVESTMENT'
    );
  }

  if (body.confirmed !== true) {
    throw new AppError(
      'You must confirm that your investment is final before submitting.',
      400,
      'CONFIRMATION_REQUIRED'
    );
  }

  return { presentationId, amount };
}

module.exports = {
  parseStrictWholeCoins,
  validateSubmitInvestment
};
