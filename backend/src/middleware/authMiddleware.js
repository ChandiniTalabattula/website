'use strict';

const { env } = require('../config/env');
const { ACCOUNT_STATUS } = require('../config/constants');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { verifyAuthToken, getSafeUserById } = require('../services/authService');

function extractToken(req) {
  if (req.cookies && req.cookies[env.cookieName]) {
    return req.cookies[env.cookieName];
  }
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

const requireAuth = asyncHandler(async (req, _res, next) => {
  const token = extractToken(req);
  if (!token) {
    throw new AppError('Authentication required. Please log in.', 401, 'UNAUTHORIZED');
  }

  let decoded;
  try {
    decoded = verifyAuthToken(token);
  } catch (err) {
    throw new AppError('Invalid or expired session. Please log in again.', 401, 'INVALID_SESSION');
  }

  const user = await getSafeUserById(decoded.sub);
  if (!user) {
    throw new AppError('Authenticated user no longer exists.', 401, 'USER_NOT_FOUND');
  }

  if (user.accountStatus === ACCOUNT_STATUS.PENDING) {
    throw new AppError('Your account is awaiting administrator activation.', 403, 'ACCOUNT_PENDING');
  }
  if (user.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
    throw new AppError('Your account has been deactivated.', 403, 'ACCOUNT_DEACTIVATED');
  }

  req.user = user;
  next();
});

module.exports = {
  extractToken,
  requireAuth
};
