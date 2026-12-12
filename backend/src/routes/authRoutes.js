'use strict';

const express = require('express');
const authController = require('../controllers/authController');
const { requireAuth } = require('../middleware/authMiddleware');
const { authRateLimiter, adminAuthRateLimiter } = require('../middleware/rateLimitMiddleware');

const router = express.Router();

router.post('/register', authRateLimiter, authController.register);
router.post('/login/participant', authRateLimiter, authController.loginParticipant);
router.post('/login/admin', adminAuthRateLimiter, authController.loginAdmin);
router.post('/logout', authController.logout);
router.get('/me', requireAuth, authController.me);

module.exports = router;
