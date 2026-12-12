'use strict';

const AppError = require('../utils/AppError');
const { ACCOUNT_STATUS } = require('../config/constants');
const { validateParticipantRegister } = require('./authValidator');

function validateAdminCreateParticipant(body) {
  const base = validateParticipantRegister(body);
  const activateImmediately = body.activateImmediately !== false;
  return { ...base, activateImmediately };
}

function validateAccountStatusUpdate(body) {
  const status = typeof body.accountStatus === 'string' ? body.accountStatus.trim().toUpperCase() : '';
  if (status !== ACCOUNT_STATUS.ACTIVE && status !== ACCOUNT_STATUS.DEACTIVATED) {
    throw new AppError('accountStatus must be ACTIVE or DEACTIVATED.', 400, 'VALIDATION_ERROR');
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
  return { accountStatus: status, reason };
}

module.exports = {
  validateAdminCreateParticipant,
  validateAccountStatusUpdate
};
