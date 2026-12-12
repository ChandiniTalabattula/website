'use strict';

const rateLimit = require('express-rate-limit');
const { env } = require('../config/env');

const noopLimiter = (_req, _res, next) => next();

const apiRateLimiter = env.isTest
  ? noopLimiter
  : rateLimit({
      windowMs: env.rateLimitWindowMs,
      max: env.rateLimitMaxRequests,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests from this network address. Please wait briefly and try again.'
        }
      }
    });

const authRateLimiter = env.isTest
  ? noopLimiter
  : rateLimit({
      windowMs: env.rateLimitWindowMs,
      max: env.authRateLimitMaxRequests,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: {
          code: 'AUTH_RATE_LIMIT_EXCEEDED',
          message: 'Too many authentication attempts. Please wait a few minutes before retrying.'
        }
      }
    });

module.exports = {
  apiRateLimiter,
  authRateLimiter
};
