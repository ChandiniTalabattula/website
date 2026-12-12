'use strict';

const rateLimit = require('express-rate-limit');
const { env } = require('../config/env');

const noopLimiter = (_req, _res, next) => next();

const apiRateLimiter = env.isTest
  ? noopLimiter
  : rateLimit({
      windowMs: env.rateLimitWindowMs,
      // Support 200-500 participants concurrently active behind shared campus Wi-Fi NAT
      max: env.isProd ? env.rateLimitMaxRequests : Math.max(env.rateLimitMaxRequests, 15000),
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
      // Allow up to 600 participant sign-ins/registrations per NAT IP during a live local college event
      max: env.isProd ? env.authRateLimitMaxRequests : Math.max(env.authRateLimitMaxRequests, 600),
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

const adminAuthRateLimiter = env.isTest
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
          message: 'Too many administrator sign-in attempts. Please wait before retrying.'
        }
      }
    });

module.exports = {
  apiRateLimiter,
  authRateLimiter,
  adminAuthRateLimiter
};
