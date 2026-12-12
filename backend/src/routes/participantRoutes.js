'use strict';

const express = require('express');
const { ROLES } = require('../config/constants');
const participantController = require('../controllers/participantController');
const { requireAuth } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.get('/me/dashboard', requireAuth, requireRole(ROLES.PARTICIPANT), participantController.getMyDashboard);

router.get('/', requireAuth, requireRole(ROLES.ADMIN), participantController.listAll);
router.post('/', requireAuth, requireRole(ROLES.ADMIN), participantController.createByAdmin);
router.post('/approve-all', requireAuth, requireRole(ROLES.ADMIN), participantController.approveAllPending);
router.get('/:id', requireAuth, requireRole(ROLES.ADMIN), participantController.getById);
router.patch('/:id/status', requireAuth, requireRole(ROLES.ADMIN), participantController.updateStatus);

module.exports = router;
