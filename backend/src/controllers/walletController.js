'use strict';

const asyncHandler = require('../utils/asyncHandler');
const walletService = require('../services/walletService');

const getMyWallet = asyncHandler(async (req, res) => {
  const summary = await walletService.getWalletSummary(req.user.id);
  res.json({ success: true, data: summary });
});

module.exports = { getMyWallet };
