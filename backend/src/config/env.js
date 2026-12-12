'use strict';

const path = require('path');
const dotenv = require('dotenv');

const rootEnvPath = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: rootEnvPath });

function parsePositiveInt(val, fallback) {
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isTest: process.env.NODE_ENV === 'test',
  isProd: process.env.NODE_ENV === 'production',
  port: parsePositiveInt(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',

  databaseUrl: process.env.DATABASE_URL || '',
  pg: {
    host: process.env.PGHOST || 'localhost',
    port: parsePositiveInt(process.env.PGPORT, 5432),
    database: process.env.PGDATABASE || 'virtual_investment_game',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || ''
  },

  jwtSecret:
    process.env.JWT_SECRET ||
    (process.env.NODE_ENV === 'test' ? 'test_only_jwt_secret_key_32_characters_long' : ''),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  cookieName: process.env.COOKIE_NAME || 'vs_auth_token',

  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
  rateLimitMaxRequests: parsePositiveInt(process.env.RATE_LIMIT_MAX_REQUESTS, 1500),
  authRateLimitMaxRequests: parsePositiveInt(process.env.AUTH_RATE_LIMIT_MAX_REQUESTS, 40),

  admins: [
    {
      email: (process.env.ADMIN1_EMAIL || '').trim().toLowerCase(),
      name: (process.env.ADMIN1_NAME || 'Lead Event Administrator').trim(),
      password: process.env.ADMIN1_PASSWORD || ''
    },
    {
      email: (process.env.ADMIN2_EMAIL || '').trim().toLowerCase(),
      name: (process.env.ADMIN2_NAME || 'Co-Event Administrator').trim(),
      password: process.env.ADMIN2_PASSWORD || ''
    }
  ]
};

function assertServerConfig() {
  if (!env.jwtSecret || env.jwtSecret.length < 24 || env.jwtSecret.includes('replace_with')) {
    throw new Error(
      'Invalid or missing JWT_SECRET in .env. Please set a strong random string (at least 32 characters).'
    );
  }
}

module.exports = { env, assertServerConfig };
