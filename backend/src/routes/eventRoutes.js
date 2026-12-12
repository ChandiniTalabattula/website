'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const eventController = require('../controllers/eventController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.get('/status', eventController.getStatus);
router.get('/admin-overview', requireAuth, requireRole(ROLES.ADMIN), eventController.getAdminOverview);
router.put('/settings', requireAuth, requireRole(ROLES.ADMIN), eventController.updateSettings);

module.exports = router;
