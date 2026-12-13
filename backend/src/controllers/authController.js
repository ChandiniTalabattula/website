'use strict';

const { env } = require('../config/env');
const asyncHandler = require('../utils/asyncHandler');
const {
  validateParticipantRegister,
  validateParticipantLogin,
  validateAdminLogin
} = require('../validators/authValidator');
const authService = require('../services/authService');

function setAuthCookie(res, token) {
  res.cookie(env.cookieName, token, {
    httpOnly: true,
    sameSite: 'none',
    secure: env.isProd,
    path: '/',
    maxAge: 12 * 60 * 60 * 1000
  });
}

const register = asyncHandler(async (req, res) => {
  const input = validateParticipantRegister(req.body || {});
  const result = await authService.registerParticipant(input);

  if (result.token) {
    setAuthCookie(res, result.token);
  }

  const io = req.app.get('io');
  if (io) {
    io.to('admins').emit('participant:registered', {
      participant: result.user,
      pendingApproval: result.pendingApproval
    });
  }

  res.status(201).json({
    success: true,
    data: {
      user: result.user,
      pendingApproval: result.pendingApproval,
      message: result.pendingApproval
        ? 'Registration submitted! An administrator must activate your account before you receive 1,000 virtual coins and log in.'
        : 'Registration successful! 1,000 virtual coins have been credited to your wallet.'
    }
  });
});

const loginParticipant = asyncHandler(async (req, res) => {
  const input = validateParticipantLogin(req.body || {});
  const result = await authService.loginParticipant(input);
  setAuthCookie(res, result.token);

  res.json({
    success: true,
    data: { user: result.user }
  });
});

const loginAdmin = asyncHandler(async (req, res) => {
  const input = validateAdminLogin(req.body || {});
  const result = await authService.loginAdmin(input);
  setAuthCookie(res, result.token);

  res.json({
    success: true,
    data: { user: result.user }
  });
});

const logout = asyncHandler(async (_req, res) => {
  res.clearCookie(env.cookieName, {
    httpOnly: true,
    sameSite: 'none',
    secure: env.isProd,
    path: '/'
  });
  res.json({ success: true, data: { message: 'Logged out successfully.' } });
});

const me = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { user: req.user }
  });
});

module.exports = {
  register,
  loginParticipant,
  loginAdmin,
  logout,
  me
};
