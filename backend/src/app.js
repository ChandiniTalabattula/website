'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { env } = require('./config/env');
const apiRoutes = require('./routes');
const { apiRateLimiter } = require('./middleware/rateLimitMiddleware');
const { notFoundHandler, globalErrorHandler } = require('./middleware/errorMiddleware');

const FRONTEND_DIR = path.resolve(__dirname, '../../frontend');

function isLocalLanOrigin(origin) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/i.test(
    origin
  );
}

function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:'],
          'connect-src': ["'self'", 'ws:', 'wss:', 'http:', 'https:'],
          'upgrade-insecure-requests': null
        }
      },
      crossOriginOpenerPolicy: false,
      originAgentCluster: false
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (env.corsOrigins.includes(origin)) return callback(null, true);
        if (!env.isProd && isLocalLanOrigin(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS policy'));
      },
      credentials: true
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api', apiRateLimiter, apiRoutes);
  app.use('/api', notFoundHandler);

  // Serve responsive frontend directly from Express so Laptop and Mobile share one origin
  app.use(express.static(FRONTEND_DIR));

  app.get('/participant.html', (_req, res) => res.redirect(302, '/participant/'));
  app.get('/admin.html', (_req, res) => res.redirect(302, '/admin/'));

  app.use(globalErrorHandler);

  return app;
}

module.exports = { createApp };
