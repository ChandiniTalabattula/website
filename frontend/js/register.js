(function (global) {
  'use strict';

  const { AppAPI, CommonUI } = global;

  document.addEventListener('DOMContentLoaded', () => {
    CommonUI.bindPasswordToggle('reg-toggle-pw', 'reg-password');
    CommonUI.bindPasswordToggle('reg-toggle-confirm', 'reg-confirm');

    const form = document.getElementById('register-form');
    const fullNameInput = document.getElementById('reg-fullname');
    const pidInput = document.getElementById('reg-pid');
    const rollInput = document.getElementById('reg-roll');
    const emailInput = document.getElementById('reg-email');
    const deptInput = document.getElementById('reg-dept');
    const pwInput = document.getElementById('reg-password');
    const confirmInput = document.getElementById('reg-confirm');

    const fullNameErr = document.getElementById('reg-fullname-err');
    const pidErr = document.getElementById('reg-pid-err');
    const emailErr = document.getElementById('reg-email-err');
    const pwErr = document.getElementById('reg-password-err');
    const confirmErr = document.getElementById('reg-confirm-err');
    const formAlert = document.getElementById('reg-form-alert');
    const submitBtn = document.getElementById('reg-submit-btn');

    const successBox = document.getElementById('reg-success-box');
    const successTitle = document.getElementById('reg-success-title');
    const successMsg = document.getElementById('reg-success-message');

    function clearErrors() {
      fullNameErr.textContent = '';
      pidErr.textContent = '';
      emailErr.textContent = '';
      pwErr.textContent = '';
      confirmErr.textContent = '';
      formAlert.classList.add('hidden');
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErrors();

      const fullName = fullNameInput.value.trim();
      const participantId = pidInput.value.trim().toUpperCase();
      const email = emailInput.value.trim().toLowerCase();
      const password = pwInput.value;
      const confirm = confirmInput.value;

      let valid = true;
      if (fullName.length < 2) {
        fullNameErr.textContent = 'Enter your full name (at least 2 characters).';
        valid = false;
      }
      if (!/^[A-Z0-9_-]{2,32}$/.test(participantId)) {
        pidErr.textContent = 'Use 2–32 letters, numbers, "-" or "_".';
        valid = false;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        emailErr.textContent = 'Enter a valid email address.';
        valid = false;
      }
      if (password.length < 6) {
        pwErr.textContent = 'Password must be at least 6 characters.';
        valid = false;
      }
      if (password !== confirm) {
        confirmErr.textContent = 'Passwords do not match.';
        valid = false;
      }
      if (!valid) return;

      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting...';

      try {
        const res = await AppAPI.apiRequest('/api/auth/register', {
          method: 'POST',
          body: {
            fullName,
            participantId,
            email,
            password,
            department: deptInput.value.trim(),
            collegeRollNo: rollInput.value.trim()
          }
        });

        form.classList.add('hidden');
        successBox.classList.remove('hidden');
        successTitle.textContent = res.pendingApproval ? 'Registration Submitted (Pending Approval)' : 'Account Activated!';
        successMsg.textContent = res.message;
      } catch (err) {
        formAlert.textContent = err.message;
        formAlert.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Register Account';
      }
    });
  });
})(window);
