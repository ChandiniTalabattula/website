'use strict';

const AppError = require('../utils/AppError');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PARTICIPANT_ID_REGEX = /^[A-Z0-9_-]{2,32}$/;

function validateParticipantRegister(body) {
  const errors = [];
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  const participantId = typeof body.participantId === 'string' ? body.participantId.trim().toUpperCase() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const department = typeof body.department === 'string' ? body.department.trim().slice(0, 120) : '';
  const collegeRollNo = typeof body.collegeRollNo === 'string' ? body.collegeRollNo.trim().slice(0, 60) : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 30) : '';

  if (fullName.length < 2 || fullName.length > 120) {
    errors.push('Full name must be between 2 and 120 characters.');
  }
  if (!PARTICIPANT_ID_REGEX.test(participantId)) {
    errors.push('Participant ID must be 2–32 characters using letters, numbers, "-" or "_".');
  }
  if (!EMAIL_REGEX.test(email) || email.length > 180) {
    errors.push('A valid email address is required.');
  }
  if (password.length < 6 || password.length > 128) {
    errors.push('Password must be between 6 and 128 characters.');
  }

  if (errors.length > 0) {
    throw new AppError(errors[0], 400, 'VALIDATION_ERROR', errors);
  }

  return { fullName, participantId, email, password, department, collegeRollNo, phone };
}

function validateParticipantLogin(body) {
  const rawIdentifier =
    typeof body.identifier === 'string'
      ? body.identifier
      : typeof body.participantId === 'string'
      ? body.participantId
      : typeof body.email === 'string'
      ? body.email
      : '';
  const identifier = rawIdentifier.trim();
  const password = typeof body.password === 'string' ? body.password : '';

  if (!identifier || !password) {
    throw new AppError('Participant ID/email and password are required.', 400, 'VALIDATION_ERROR');
  }

  return { identifier, password };
}

function validateAdminLogin(body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!EMAIL_REGEX.test(email) || !password) {
    throw new AppError('Valid administrator email and password are required.', 400, 'VALIDATION_ERROR');
  }

  return { email, password };
}

module.exports = {
  validateParticipantRegister,
  validateParticipantLogin,
  validateAdminLogin
};
