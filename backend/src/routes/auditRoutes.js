'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const auditController = require('../controllers/auditController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.get('/', requireAuth, requireRole(ROLES.ADMIN), auditController.listLogs);

module.exports = router;
