'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const presentationController = require('../controllers/presentationController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.get('/', requireAuth, presentationController.listAll);

router.post('/', requireAuth, requireRole(ROLES.ADMIN), presentationController.create);
router.post('/next', requireAuth, requireRole(ROLES.ADMIN), presentationController.next);
router.put('/:id', requireAuth, requireRole(ROLES.ADMIN), presentationController.update);
router.post('/:id/start', requireAuth, requireRole(ROLES.ADMIN), presentationController.start);
router.post('/:id/pause', requireAuth, requireRole(ROLES.ADMIN), presentationController.pause);
router.post('/:id/resume', requireAuth, requireRole(ROLES.ADMIN), presentationController.resume);
router.post('/:id/understanding', requireAuth, requireRole(ROLES.ADMIN), presentationController.understanding);
router.post('/:id/end', requireAuth, requireRole(ROLES.ADMIN), presentationController.end);
router.get('/:id/distribution', requireAuth, requireRole(ROLES.ADMIN), presentationController.getDistribution);
router.post('/:id/complete', requireAuth, requireRole(ROLES.ADMIN), presentationController.completeAndSettle);

module.exports = router;
