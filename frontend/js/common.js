/* ==========================================================================
   COMMON UI UTILITIES
   ========================================================================== */

(function (global) {
  'use strict';

  function formatCoins(amount) {
    const num = Number(amount || 0);
    return num.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function formatTime(isoString) {
    if (!isoString) return '—';
    const d = new Date(isoString);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function formatCountdown(seconds) {
    const clamped = Math.max(0, Math.ceil(Number(seconds || 0)));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getPhaseLabel(status) {
    switch (status) {
      case 'WAITING':
        return 'Waiting';
      case 'ACTIVE':
        return 'Presentation Active';
      case 'UNDERSTANDING':
        return '30s Understanding Window';
      case 'PAUSED':
        return 'Paused';
      case 'INVESTMENT_CLOSED':
        return 'Investment Closed';
      case 'COMPLETED':
        return 'Completed';
      default:
        return status || '—';
    }
  }

  function getPhaseBadgeClass(status) {
    switch (status) {
      case 'ACTIVE':
        return 'badge-success';
      case 'UNDERSTANDING':
        return 'badge-warning';
      case 'PAUSED':
        return 'badge-warning';
      case 'INVESTMENT_CLOSED':
        return 'badge-danger';
      case 'COMPLETED':
        return 'badge-primary';
      default:
        return 'badge-neutral';
    }
  }

  function showToast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    const text = document.createElement('span');
    text.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-ghost btn-sm';
    closeBtn.style.padding = '2px 6px';
    closeBtn.setAttribute('aria-label', 'Dismiss');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => toast.remove());

    toast.appendChild(text);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 4500);
  }

  function bindPasswordToggle(buttonId, inputId) {
    const btn = document.getElementById(buttonId);
    const input = document.getElementById(inputId);
    if (!btn || !input) return;

    btn.addEventListener('click', () => {
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
      btn.setAttribute('aria-pressed', String(isPassword));
    });
  }

  function openModal(modalEl) {
    if (!modalEl) return;
    modalEl.classList.remove('hidden');
    const focusable = modalEl.querySelector('input:not([type="hidden"]), select, button, textarea');
    if (focusable) focusable.focus();
  }

  function closeModal(modalEl) {
    if (!modalEl) return;
    modalEl.classList.add('hidden');
  }

  function setConnPill(pillEl, textEl, isConnected) {
    if (!pillEl) return;
    pillEl.classList.toggle('connected', Boolean(isConnected));
    pillEl.classList.toggle('disconnected', !isConnected);
    if (textEl) {
      textEl.textContent = isConnected ? 'Live' : 'Reconnecting';
    }
  }

  global.CommonUI = {
    formatCoins,
    formatTime,
    formatCountdown,
    escapeHtml,
    getPhaseLabel,
    getPhaseBadgeClass,
    showToast,
    bindPasswordToggle,
    openModal,
    closeModal,
    setConnPill
  };
})(window);
