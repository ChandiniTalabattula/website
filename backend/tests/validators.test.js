'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateParticipantRegister, validateAdminLogin } = require('../src/validators/authValidator');
const { validateSubmitInvestment } = require('../src/validators/investmentValidator');
const { validateCreatePresentation } = require('../src/validators/presentationValidator');

test('authValidator validates and normalizes participant registration input', () => {
  const clean = validateParticipantRegister({
    fullName: '  Priya Nair  ',
    participantId: ' p101 ',
    email: ' PRIYA@College.EDU ',
    password: 'SecretPassword123'
  });

  assert.equal(clean.fullName, 'Priya Nair');
  assert.equal(clean.participantId, 'P101');
  assert.equal(clean.email, 'priya@college.edu');

  assert.throws(
    () =>
      validateParticipantRegister({
        fullName: 'A',
        participantId: 'P101',
        email: 'a@b.com',
        password: 'password123'
      }),
    /Full name/
  );
  assert.throws(
    () =>
      validateParticipantRegister({
        fullName: 'Priya',
        participantId: 'P 101!',
        email: 'a@b.com',
        password: 'password123'
      }),
    /Participant ID/
  );
  assert.throws(
    () =>
      validateParticipantRegister({
        fullName: 'Priya',
        participantId: 'P101',
        email: 'bad-email',
        password: 'password123'
      }),
    /valid email/
  );
});

test('validateAdminLogin accepts email+password or password-only login and rejects invalid inputs', () => {
  assert.deepEqual(validateAdminLogin({ email: ' ADMIN1@Event.Local ', password: 'Secret!' }), {
    email: 'admin1@event.local',
    password: 'Secret!'
  });
  assert.deepEqual(validateAdminLogin({ password: 'Secret!' }), {
    email: null,
    password: 'Secret!'
  });
  assert.throws(() => validateAdminLogin({ email: 'not-an-email', password: 'Secret!' }), /Valid administrator email/);
  assert.throws(() => validateAdminLogin({ password: '' }), /Admin password is required/);
});

test('investmentValidator enforces >=100 whole numbers and confirmation flag', () => {
  const ok = validateSubmitInvestment({ presentationId: 1, amount: 250, confirmed: true });
  assert.deepEqual(ok, { presentationId: 1, amount: 250 });

  assert.throws(() => validateSubmitInvestment({ presentationId: 1, amount: 99, confirmed: true }), /Minimum investment/);
  assert.throws(() => validateSubmitInvestment({ presentationId: 1, amount: 150.5, confirmed: true }), /Fractional/);
  assert.throws(() => validateSubmitInvestment({ presentationId: 1, amount: '150.5', confirmed: true }), /whole number/);
  assert.throws(() => validateSubmitInvestment({ presentationId: 1, amount: 200, confirmed: false }), /confirm/);
});

test('presentationValidator validates positive order and durations', () => {
  const valid = validateCreatePresentation({
    presenterId: 5,
    title: 'Solar Microgrid',
    description: 'Clean energy',
    presentationOrder: 1,
    durationSeconds: 180,
    understandingPeriodSeconds: 30
  });
  assert.equal(valid.presenterId, 5);
  assert.equal(valid.presentationOrder, 1);

  assert.throws(
    () =>
      validateCreatePresentation({
        presenterId: 5,
        title: 'X',
        presentationOrder: 1
      }),
    /title/
  );
});
