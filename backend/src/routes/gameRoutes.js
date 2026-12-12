'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const gameController = require('../controllers/gameController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');
const { authRateLimiter } = require('../middleware/rateLimitMiddleware');

const router = express.Router();

router.post('/team-enter', authRateLimiter, gameController.enterTeam);
router.get('/state', requireAuth, gameController.getState);
router.post('/invest', requireAuth, gameController.invest);

router.post('/presentations/start', requireAuth, requireRole(ROLES.ADMIN), gameController.startPresentation);
router.post('/presentations/skip', requireAuth, requireRole(ROLES.ADMIN), gameController.skipPresentation);
router.post('/presentations/open-auction', requireAuth, requireRole(ROLES.ADMIN), gameController.openAuction);
router.post('/presentations/pause', requireAuth, requireRole(ROLES.ADMIN), gameController.pauseAuction);
router.post('/presentations/resume', requireAuth, requireRole(ROLES.ADMIN), gameController.resumeAuction);
router.post('/presentations/adjust', requireAuth, requireRole(ROLES.ADMIN), gameController.adjustTimer);
router.post('/presentations/restart', requireAuth, requireRole(ROLES.ADMIN), gameController.restartTimer);
router.post('/presentations/close', requireAuth, requireRole(ROLES.ADMIN), gameController.closeAuction);

router.put('/settings', requireAuth, requireRole(ROLES.ADMIN), gameController.updateSettings);
router.patch('/teams/:id', requireAuth, requireRole(ROLES.ADMIN), gameController.updateTeam);
router.delete('/teams/:id', requireAuth, requireRole(ROLES.ADMIN), gameController.deleteTeam);
router.post('/results/publish', requireAuth, requireRole(ROLES.ADMIN), gameController.publishResults);
router.post('/results/unpublish', requireAuth, requireRole(ROLES.ADMIN), gameController.unpublishResults);
router.post('/reset', requireAuth, requireRole(ROLES.ADMIN), gameController.resetEvent);

module.exports = router;
