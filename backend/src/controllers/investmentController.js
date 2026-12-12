'use strict';

const asyncHandler = require('../utils/asyncHandler');
const { validateSubmitInvestment } = require('../validators/investmentValidator');
const investmentService = require('../services/investmentService');

const submit = asyncHandler(async (req, res) => {
  const input = validateSubmitInvestment(req.body || {});
  const result = await investmentService.submitInvestment(req.user.id, input);

  const io = req.app.get('io');
  if (io) {
    // Private confirmation and wallet update ONLY to this participant
    io.to(`user:${req.user.id}`).emit('wallet:updated', result.wallet);
    io.to(`user:${req.user.id}`).emit('investment:confirmed', result.investment);

    // Real-time monitoring feed ONLY to authorized administrators
    io.to('admins').emit('investment:created', {
      investment: result.investment,
      presentationPool: result.presentationPool
    });

    // Aggregate-only stage pool stats for other participants (zero private wallet leakage)
    io.to('participants').emit('presentation:poolUpdated', {
      presentationId: result.investment.presentationId,
      totalInvested: result.presentationPool.totalInvested,
      investorCount: result.presentationPool.investorCount
    });
  }

  res.status(201).json({
    success: true,
    data: {
      investment: result.investment,
      wallet: result.wallet
    }
  });
});

const listMine = asyncHandler(async (req, res) => {
  const investments = await investmentService.listParticipantInvestments(req.user.id);
  res.json({ success: true, data: { investments } });
});

const listForAdmin = asyncHandler(async (req, res) => {
  const { presentationId = null, search = '' } = req.query;
  const investments = await investmentService.listAdminInvestments({ presentationId, search });
  res.json({ success: true, data: { investments } });
});

module.exports = {
  submit,
  listMine,
  listForAdmin
};
