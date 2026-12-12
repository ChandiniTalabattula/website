'use strict';

const express = require('express');
const { getPool } = require('../database/pool');
const asyncHandler = require('../utils/asyncHandler');
const authRoutes = require('./authRoutes');
const eventRoutes = require('./eventRoutes');
const participantRoutes = require('./participantRoutes');
const walletRoutes = require('./walletRoutes');
const presentationRoutes = require('./presentationRoutes');
const investmentRoutes = require('./investmentRoutes');
const resultsRoutes = require('./resultsRoutes');
const auditRoutes = require('./auditRoutes');
const gameRoutes = require('./gameRoutes');

const router = express.Router();

router.get(
  '/health',
  asyncHandler(async (_req, res) => {
    await getPool().query('SELECT 1');
    res.json({
      success: true,
      data: {
        status: 'ok',
        database: 'connected',
        serverTime: new Date().toISOString()
      }
    });
  })
);

router.use('/auth', authRoutes);
router.use('/event', eventRoutes);
router.use('/participants', participantRoutes);
router.use('/wallet', walletRoutes);
router.use('/presentations', presentationRoutes);
router.use('/investments', investmentRoutes);
router.use('/results', resultsRoutes);
router.use('/audit-logs', auditRoutes);
router.use('/game', gameRoutes);

module.exports = router;
