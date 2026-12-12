'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const resultsController = require('../controllers/resultsController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.get('/', requireAuth, resultsController.getResults);
router.get('/preview', requireAuth, requireRole(ROLES.ADMIN), resultsController.preview);
router.post('/publish', requireAuth, requireRole(ROLES.ADMIN), resultsController.publish);

module.exports = router;
