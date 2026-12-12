'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const walletController = require('../controllers/walletController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.get('/me', requireAuth, requireRole(ROLES.PARTICIPANT), walletController.getMyWallet);

module.exports = router;
