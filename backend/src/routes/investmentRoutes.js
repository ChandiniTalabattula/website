'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const investmentController = require('../controllers/investmentController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.post('/', requireAuth, requireRole(ROLES.PARTICIPANT), investmentController.submit);
router.get('/me', requireAuth, requireRole(ROLES.PARTICIPANT), investmentController.listMine);
router.get('/admin', requireAuth, requireRole(ROLES.ADMIN), investmentController.listForAdmin);

module.exports = router;
