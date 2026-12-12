'use strict';

const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const presentationService = require('../services/presentationService');
const eventService = require('../services/eventService');
const walletService = require('../services/walletService');
const {
  validateCreatePresentation,
  validateUpdatePresentation
} = require('../validators/presentationValidator');

function parseId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('Invalid presentation ID.', 400, 'VALIDATION_ERROR');
  }
  return id;
}

async function broadcastPresentationEvent(req, eventName) {
  const io = req.app.get('io');
  if (!io) return;
  const snapshot = await eventService.getPublicEventSnapshot();
  io.emit(eventName, snapshot);
  io.emit('event:statusChanged', snapshot);
}

const listAll = asyncHandler(async (_req, res) => {
  const presentations = await presentationService.listPresentations();
  res.json({ success: true, data: { presentations } });
});

const create = asyncHandler(async (req, res) => {
  const input = validateCreatePresentation(req.body || {});
  const presentation = await presentationService.createPresentation(req.user.id, input);
  await broadcastPresentationEvent(req, 'event:statusChanged');
  res.status(201).json({ success: true, data: { presentation } });
});

const update = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const updates = validateUpdatePresentation(req.body || {});
  const presentation = await presentationService.updatePresentation(req.user.id, id, updates);
  await broadcastPresentationEvent(req, 'event:statusChanged');
  res.json({ success: true, data: { presentation } });
});

const start = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const presentation = await presentationService.startPresentation(req.user.id, id);
  await broadcastPresentationEvent(req, 'presentation:started');
  res.json({ success: true, data: { presentation } });
});

const pause = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const presentation = await presentationService.pausePresentation(req.user.id, id);
  await broadcastPresentationEvent(req, 'presentation:paused');
  res.json({ success: true, data: { presentation } });
});

const resume = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const presentation = await presentationService.resumePresentation(req.user.id, id);
  await broadcastPresentationEvent(req, 'presentation:resumed');
  res.json({ success: true, data: { presentation } });
});

const understanding = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const presentation = await presentationService.startUnderstandingPeriod(req.user.id, id);
  await broadcastPresentationEvent(req, 'presentation:understanding');
  res.json({ success: true, data: { presentation } });
});

const end = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const presentation = await presentationService.endPresentationAndCloseInvestments(req.user.id, id);
  await broadcastPresentationEvent(req, 'presentation:ended');
  res.json({ success: true, data: { presentation } });
});

const getDistribution = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const data = await presentationService.getDistributionPreview(id);
  res.json({ success: true, data });
});

const completeAndSettle = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const result = await presentationService.completeAndSettlePresentation(req.user.id, id);

  const io = req.app.get('io');
  if (io) {
    const snapshot = await eventService.getPublicEventSnapshot();
    io.emit('presentation:completed', snapshot);
    io.emit('event:statusChanged', snapshot);

    for (const userId of result.affectedUserIds) {
      try {
        const walletData = await walletService.getWalletSummary(userId);
        io.to(`user:${userId}`).emit('wallet:updated', walletData.wallet);
      } catch (_err) {
        // Ignore single notification error after committed settlement
      }
    }
  }

  res.json({ success: true, data: result });
});

const next = asyncHandler(async (req, res) => {
  const nextPresentation = await presentationService.advanceToNextPresentation(req.user.id);
  await broadcastPresentationEvent(req, 'event:statusChanged');
  res.json({ success: true, data: { nextPresentation } });
});

module.exports = {
  listAll,
  create,
  update,
  start,
  pause,
  resume,
  understanding,
  end,
  getDistribution,
  completeAndSettle,
  next
};
