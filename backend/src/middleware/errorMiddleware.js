'use strict';

const { env } = require('../config/env');

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `API endpoint ${req.method} ${req.originalUrl} was not found.`
    }
  });
}

function globalErrorHandler(err, _req, res, _next) {
  const statusCode = err.isOperational && err.statusCode ? err.statusCode : 500;
  const code = err.isOperational && err.code ? err.code : 'INTERNAL_ERROR';
  const message =
    err.isOperational && err.message
      ? err.message
      : 'An unexpected server error occurred. Please try again.';

  if (statusCode >= 500 && !env.isTest) {
    console.error('[error]', err);
  }

  const payload = {
    success: false,
    error: {
      code,
      message
    }
  };

  if (err.details) {
    payload.error.details = err.details;
  }

  res.status(statusCode).json(payload);
}

module.exports = {
  notFoundHandler,
  globalErrorHandler
};
