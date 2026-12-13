'use strict';

const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { env } = require('../config/env');
const { validateTeamEnter } = require('../validators/authValidator');
const { parseStrictWholeCoins } = require('../validators/investmentValidator');
const gameService = require('../services/gameService');

function setAuthCookie(res, token) {
  res.cookie(env.cookieName, token, {
    httpOnly: true,
    sameSite: 'none',
    secure: env.isProd,
    path: '/',
    maxAge: 12 * 60 * 60 * 1000
  });
}

function broadcastGameUpdated(req, extraEvent = null, extraPayload = {}) {
  const io = req.app.get('io');
  if (!io) return;
  io.emit('game:updated', { at: Date.now() });
  if (extraEvent) {
    io.emit(extraEvent, extraPayload);
  }
}

const enterTeam = asyncHandler(async (req, res) => {
  const input = validateTeamEnter(req.body || {});
  const result = await gameService.enterTeam(input);
  setAuthCookie(res, result.token);
  broadcastGameUpdated(req);

  res.status(result.isNewTeam ? 201 : 200).json({
    success: true,
    data: {
      user: result.user,
      isNewTeam: result.isNewTeam
    }
  });
});

const getState = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const data = await gameService.getGameState(req.user, io);
  res.json({ success: true, data });
});

const startPresentation = asyncHandler(async (req, res) => {
  const presenterUserId = Number(req.body?.presenterUserId);
  if (!Number.isInteger(presenterUserId) || presenterUserId <= 0) {
    throw new AppError('Select a team to present.', 400, 'VALIDATION_ERROR');
  }
  await gameService.startPresentationStage(req.user.id, presenterUserId);
  broadcastGameUpdated(req, 'presentation:started');
  res.json({ success: true, data: { message: 'Presentation started.' } });
});

const skipPresentation = asyncHandler(async (req, res) => {
  await gameService.skipPresentationStage(req.user.id);
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Presentation skipped.' } });
});

const openAuction = asyncHandler(async (req, res) => {
  await gameService.openAuction(req.user.id);
  broadcastGameUpdated(req, 'presentation:started');
  res.json({ success: true, data: { message: 'Auction opened.' } });
});

const pauseAuction = asyncHandler(async (req, res) => {
  await gameService.pauseAuction(req.user.id);
  broadcastGameUpdated(req, 'presentation:paused');
  res.json({ success: true, data: { message: 'Auction paused.' } });
});

const resumeAuction = asyncHandler(async (req, res) => {
  await gameService.resumeAuction(req.user.id);
  broadcastGameUpdated(req, 'presentation:resumed');
  res.json({ success: true, data: { message: 'Auction resumed.' } });
});

const adjustTimer = asyncHandler(async (req, res) => {
  const deltaSeconds = Number(req.body?.deltaSeconds);
  await gameService.adjustAuctionTimer(req.user.id, deltaSeconds);
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Timer adjusted.' } });
});

const restartTimer = asyncHandler(async (req, res) => {
  await gameService.restartAuctionTimer(req.user.id);
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Timer restarted.' } });
});

const closeAuction = asyncHandler(async (req, res) => {
  const dist = await gameService.closeCurrentAuction(req.user.id);
  broadcastGameUpdated(req, 'presentation:completed', { distribution: dist });
  res.json({ success: true, data: { distribution: dist } });
});

const invest = asyncHandler(async (req, res) => {
  const amount = parseStrictWholeCoins(req.body?.amount);
  const onBehalfOfUserId = req.body?.onBehalfOfUserId ? Number(req.body.onBehalfOfUserId) : null;
  const result = await gameService.submitMathClubInvestment(req.user, { amount, onBehalfOfUserId });

  const io = req.app.get('io');
  if (io) {
    // Notify the investing team privately
    io.to(`user:${result.investorUserId}`).emit('wallet:updated', {
      currentBalance: result.balance
    });
    io.to(`user:${result.investorUserId}`).emit('investment:confirmed', result.investment);

    // Notify administrators for live monitoring without disrupting other participants' input forms
    io.to('admins').emit('investment:created', {
      investment: result.investment,
      presentationPool: { totalInvested: result.pot, investorCount: result.investorCount }
    });
    io.to('admins').emit('game:updated', { at: Date.now() });

    // Broadcast ONLY aggregate pool stats to participants so active bid inputs are preserved
    io.to('participants').emit('game:poolUpdated', {
      presentationId: result.presentationId,
      pot: result.pot,
      investorCount: result.investorCount,
      at: Date.now()
    });
  }

  res.status(201).json({ success: true, data: result });
});

const updateSettings = asyncHandler(async (req, res) => {
  await gameService.updateGameSettings(req.user.id, req.body || {});
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Settings updated.' } });
});

const updateTeam = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('Invalid team ID.', 400, 'VALIDATION_ERROR');
  }
  await gameService.updateTeamByAdmin(req.user.id, id, req.body || {});
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Team updated.' } });
});

const deleteTeam = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('Invalid team ID.', 400, 'VALIDATION_ERROR');
  }
  await gameService.deleteTeamByAdmin(req.user.id, id);
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Team removed.' } });
});

const publishResults = asyncHandler(async (req, res) => {
  const topTen = await gameService.publishFinalTopTen(req.user.id);
  broadcastGameUpdated(req, 'results:published', { topTen });
  res.json({ success: true, data: { topTen } });
});

const unpublishResults = asyncHandler(async (req, res) => {
  await gameService.unpublishFinalTopTen(req.user.id);
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Final Top 10 hidden.' } });
});

const resetEvent = asyncHandler(async (req, res) => {
  const mode = req.body?.mode === 'clear_all' ? 'clear_all' : 'keep_teams';
  await gameService.resetGame(req.user.id, mode);
  broadcastGameUpdated(req);
  res.json({ success: true, data: { message: 'Event reset complete.' } });
});

module.exports = {
  enterTeam,
  getState,
  startPresentation,
  skipPresentation,
  openAuction,
  pauseAuction,
  resumeAuction,
  adjustTimer,
  restartTimer,
  closeAuction,
  invest,
  updateSettings,
  updateTeam,
  deleteTeam,
  publishResults,
  unpublishResults,
  resetEvent
};
