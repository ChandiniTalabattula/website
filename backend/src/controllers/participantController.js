'use strict';

const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const participantService = require('../services/participantService');
const {
  validateAdminCreateParticipant,
  validateAccountStatusUpdate
} = require('../validators/participantValidator');

const getMyDashboard = asyncHandler(async (req, res) => {
  const data = await participantService.getParticipantDashboard(req.user.id);
  res.json({ success: true, data });
});

const listAll = asyncHandler(async (req, res) => {
  const { search = '', status = 'ALL' } = req.query;
  const participants = await participantService.listParticipants({ search, status });
  res.json({ success: true, data: { participants } });
});

const getById = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('Invalid participant ID.', 400, 'VALIDATION_ERROR');
  }
  const detail = await participantService.getParticipantProfileDetail(id);
  res.json({ success: true, data: detail });
});

const createByAdmin = asyncHandler(async (req, res) => {
  const input = validateAdminCreateParticipant(req.body || {});
  const created = await participantService.createParticipantByAdmin(req.user.id, input);

  const io = req.app.get('io');
  if (io) {
    io.to('admins').emit('participant:registered', { participant: created, pendingApproval: !input.activateImmediately });
  }

  res.status(201).json({ success: true, data: { participant: created } });
});

const updateStatus = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('Invalid participant ID.', 400, 'VALIDATION_ERROR');
  }
  const input = validateAccountStatusUpdate(req.body || {});
  const updated = await participantService.updateParticipantAccountStatus(req.user.id, id, input);

  const io = req.app.get('io');
  if (io) {
    io.to(`user:${updated.id}`).emit('account:statusChanged', {
      accountStatus: updated.accountStatus,
      currentBalance: updated.currentBalance
    });
    io.to('admins').emit('participant:updated', { participant: updated });
  }

  res.json({ success: true, data: { participant: updated } });
});

const approveAllPending = asyncHandler(async (req, res) => {
  const result = await participantService.approveAllPendingParticipants(req.user.id);
  const io = req.app.get('io');
  if (io) {
    io.to('admins').emit('participant:bulkApproved', result);
  }
  res.json({ success: true, data: result });
});

module.exports = {
  getMyDashboard,
  listAll,
  getById,
  createByAdmin,
  updateStatus,
  approveAllPending
};
