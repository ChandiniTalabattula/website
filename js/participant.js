/* ==========================================================================
   PARTICIPANT INTERFACE LOGIC
   Handles mock authentication, wallet stats, live countdown,
   single final investment confirmation, history, leaderboard & final Top 10.
   ========================================================================== */

(function (global) {
  'use strict';

  const { MockData, Calculations, CommonUI } = global;
  const STATUS = MockData.PRESENTATION_STATUS;

  let activeTab = 'live';
  let pendingInvestmentAmount = null;
  let timerInterval = null;

  const dom = {};

  function cacheDOM() {
    dom.loginView = document.getElementById('participant-login-view');
    dom.dashView = document.getElementById('participant-dashboard-view');

    // Login
    dom.loginForm = document.getElementById('p-login-form');
    dom.idInput = document.getElementById('p-id-input');
    dom.pwInput = document.getElementById('p-password-input');
    dom.idErr = document.getElementById('p-id-error');
    dom.pwErr = document.getElementById('p-password-error');
    dom.loginAlert = document.getElementById('p-login-alert');

    // Header
    dom.hdrName = document.getElementById('hdr-p-name');
    dom.hdrId = document.getElementById('hdr-p-id');
    dom.profileBtn = document.getElementById('p-profile-btn');
    dom.profileMenu = document.getElementById('p-profile-menu');
    dom.logoutBtn = document.getElementById('p-logout-btn');
    dom.menuName = document.getElementById('menu-p-name');
    dom.menuId = document.getElementById('menu-p-id');
    dom.menuElig = document.getElementById('menu-p-elig');

    // Wallet Stats
    dom.statInitial = document.getElementById('stat-initial');
    dom.statAvailable = document.getElementById('stat-available');
    dom.statInvested = document.getElementById('stat-invested');
    dom.statRewards = document.getElementById('stat-rewards');
    dom.statCount = document.getElementById('stat-count');
    dom.statEligMeta = document.getElementById('stat-elig-meta');

    // Stage
    dom.stageBadge = document.getElementById('stage-status-badge');
    dom.stageAvatar = document.getElementById('stage-presenter-avatar');
    dom.stageName = document.getElementById('stage-presenter-name');
    dom.stageId = document.getElementById('stage-presenter-id');
    dom.countdownBox = document.getElementById('stage-countdown-box');
    dom.countdownLabel = document.getElementById('stage-countdown-label');
    dom.countdownVal = document.getElementById('stage-countdown-value');
    dom.windowText = document.getElementById('stage-window-text');
    dom.progressText = document.getElementById('stage-progress-text');
    dom.progressBar = document.getElementById('stage-progress-bar');
    dom.pubSummary = document.getElementById('stage-published-summary');
    dom.pubPresenterId = document.getElementById('pub-presenter-id');
    dom.pubDetails = document.getElementById('pub-summary-details');

    // Investment Panel
    dom.investForm = document.getElementById('invest-form');
    dom.invTargetLabel = document.getElementById('inv-target-label');
    dom.invAvailLabel = document.getElementById('inv-available-label');
    dom.invInput = document.getElementById('invest-amount-input');
    dom.invErr = document.getElementById('invest-amount-error');
    dom.investAlready = document.getElementById('invest-already-state');
    dom.alreadyAmount = document.getElementById('already-amount');
    dom.alreadyPresenter = document.getElementById('already-presenter');
    dom.alreadyTime = document.getElementById('already-time');
    dom.investBlocked = document.getElementById('invest-blocked-state');
    dom.blockedTitle = document.getElementById('blocked-title');
    dom.blockedMsg = document.getElementById('blocked-message');

    // Tables & Results
    dom.historyTbody = document.getElementById('p-history-tbody');
    dom.leaderboardTbody = document.getElementById('p-leaderboard-tbody');
    dom.leaderboardTag = document.getElementById('p-leaderboard-tag');
    dom.resultsPending = document.getElementById('p-results-pending');
    dom.resultsPublished = document.getElementById('p-results-published');
    dom.podiumContainer = document.getElementById('p-podium-container');
    dom.finalTbody = document.getElementById('p-final-tbody');

    // Modal
    dom.modal = document.getElementById('invest-confirm-modal');
    dom.modalAmount = document.getElementById('modal-inv-amount');
    dom.modalPresenter = document.getElementById('modal-inv-presenter');
    dom.modalRemaining = document.getElementById('modal-inv-remaining');
    dom.modalCloseX = document.getElementById('confirm-close-x');
    dom.modalCancel = document.getElementById('confirm-cancel-btn');
    dom.modalSubmit = document.getElementById('confirm-submit-btn');
  }

  function getCurrentParticipant(state) {
    const session = MockData.getSession();
    if (!session || session.role !== 'participant') return null;
    return state.participants.find((p) => p.id === session.userId) || null;
  }

  function handleLogin(e) {
    e.preventDefault();
    dom.idErr.textContent = '';
    dom.pwErr.textContent = '';
    dom.loginAlert.classList.add('hidden');

    const rawId = dom.idInput.value.trim().toUpperCase();
    const password = dom.pwInput.value;

    let valid = true;
    if (!rawId) {
      dom.idErr.textContent = 'Participant ID is required (e.g., P01).';
      valid = false;
    }
    if (!password) {
      dom.pwErr.textContent = 'Password is required.';
      valid = false;
    }
    if (!valid) return;

    const state = MockData.loadState();
    const match = state.participants.find((p) => p.id === rawId && p.password === password);

    if (!match) {
      dom.loginAlert.textContent = 'Invalid Participant ID or password. Use P01–P20 and demo123.';
      dom.loginAlert.classList.remove('hidden');
      return;
    }

    MockData.setSession({ role: 'participant', userId: match.id });
    CommonUI.showToast(`Welcome, ${match.name}`, 'success');
    renderApp();
  }

  function handleLogout() {
    MockData.clearSession();
    dom.profileMenu.classList.add('hidden');
    dom.loginForm.reset();
    renderApp();
  }

  /**
   * Automatically close the 30s window if time elapsed while participant views page.
   */
  function syncWindowExpiry(state) {
    const pres = state.presentation;
    if (pres.status === STATUS.ADDITIONAL_30S && pres.additionalWindowEndsAt) {
      if (Date.now() >= pres.additionalWindowEndsAt) {
        const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);
        const presInvestments = state.investments.filter((i) => i.presenterId === pres.currentPresenterId);
        pres.status = STATUS.CLOSED;
        pres.closedAt = new Date().toISOString();
        pres.lastDistribution = Calculations.calculateDistribution(
          pres.currentPresenterId,
          presenter ? presenter.name : pres.currentPresenterId,
          presInvestments
        );
        MockData.saveState(state);
      }
    }
  }

  function updateCountdownDisplay(state) {
    const pres = state.presentation;
    dom.countdownBox.classList.remove('is-urgent');

    if (pres.status === STATUS.ADDITIONAL_30S && pres.additionalWindowEndsAt) {
      const remainingSec = (pres.additionalWindowEndsAt - Date.now()) / 1000;
      dom.countdownBox.classList.add('is-urgent');
      dom.countdownLabel.textContent = 'Closing In';
      dom.countdownVal.textContent = CommonUI.formatCountdown(remainingSec);
    } else if (pres.status === STATUS.RUNNING && pres.startedAt) {
      const elapsedSec = Math.floor((Date.now() - pres.startedAt) / 1000);
      dom.countdownLabel.textContent = 'Live Elapsed';
      dom.countdownVal.textContent = CommonUI.formatCountdown(elapsedSec);
    } else if (pres.status === STATUS.WAITING) {
      dom.countdownLabel.textContent = 'Status';
      dom.countdownVal.textContent = 'Standby';
    } else {
      dom.countdownLabel.textContent = 'Window';
      dom.countdownVal.textContent = 'Closed';
    }
  }

  function renderApp() {
    const state = MockData.loadState();
    syncWindowExpiry(state);
    const user = getCurrentParticipant(state);

    if (!user) {
      dom.loginView.classList.remove('hidden');
      dom.dashView.classList.add('hidden');
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      return;
    }

    dom.loginView.classList.add('hidden');
    dom.dashView.classList.remove('hidden');

    renderHeaderAndWallet(user);
    renderLiveStage(state, user);
    renderHistory(state, user);
    renderLeaderboard(state, user);
    renderFinalResults(state, user);

    if (!timerInterval) {
      timerInterval = setInterval(() => {
        const currentState = MockData.loadState();
        const prevStatus = currentState.presentation.status;
        syncWindowExpiry(currentState);
        if (prevStatus !== currentState.presentation.status) {
          renderApp();
        } else {
          updateCountdownDisplay(currentState);
        }
      }, 500);
    }
  }

  function renderHeaderAndWallet(user) {
    dom.hdrName.textContent = user.name;
    dom.hdrId.textContent = user.id;
    dom.menuName.textContent = user.name;
    dom.menuId.textContent = user.id;

    const eligible = Calculations.isParticipantEligible(user);
    dom.menuElig.textContent = eligible ? 'Eligible' : 'Not Yet Eligible';
    dom.menuElig.style.color = eligible ? 'var(--success)' : 'var(--warning)';

    dom.statInitial.textContent = CommonUI.formatCoins(user.initialCoins);
    dom.statAvailable.textContent = CommonUI.formatCoins(user.currentBalance);
    dom.statInvested.textContent = CommonUI.formatCoins(user.totalInvested);
    dom.statRewards.textContent = CommonUI.formatCoins(user.totalRewardsReceived);
    dom.statCount.textContent = String(user.investmentCount);
    dom.statEligMeta.textContent = eligible ? 'Eligible for Final Top 10' : 'Make 1+ investment to qualify';
  }

  function renderLiveStage(state, user) {
    const pres = state.presentation;
    const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);
    const completedCount = state.participants.filter((p) => p.status === 'Completed').length;
    const totalCount = state.participants.length;

    dom.stageBadge.textContent = pres.status;
    dom.stageBadge.className = `badge ${CommonUI.getStatusBadgeClass(pres.status)}`;

    if (presenter) {
      dom.stageAvatar.textContent = presenter.id;
      dom.stageName.textContent = presenter.name;
      dom.stageId.textContent = presenter.id;
    } else {
      dom.stageAvatar.textContent = 'END';
      dom.stageName.textContent = 'All Presentations Completed';
      dom.stageId.textContent = '—';
    }

    const isWindowOpen = pres.status === STATUS.RUNNING || pres.status === STATUS.ADDITIONAL_30S;
    dom.windowText.textContent =
      pres.status === STATUS.RUNNING
        ? 'Open (Presentation Live)'
        : pres.status === STATUS.ADDITIONAL_30S
        ? 'Closing Soon (Additional 30 Seconds)'
        : 'Closed';

    dom.progressText.textContent = `${completedCount} of ${totalCount} completed`;
    dom.progressBar.style.width = `${Math.round((completedCount / totalCount) * 100)}%`;

    updateCountdownDisplay(state);

    // Show published summary if current stage is Published
    if (pres.status === STATUS.PUBLISHED && pres.lastDistribution) {
      const dist = pres.lastDistribution;
      dom.pubSummary.classList.remove('hidden');
      dom.pubPresenterId.textContent = `${dist.presenterId} (${dist.presenterName})`;
      dom.pubDetails.textContent = `Total Pool: ${CommonUI.formatCoins(dist.totalPool)} coins • Presenter (75%): ${CommonUI.formatCoins(dist.presenterShare)} coins • Investor Pool (25%): ${CommonUI.formatCoins(dist.investorPool)} coins`;
    } else {
      dom.pubSummary.classList.add('hidden');
    }

    // Investment Panel state machine
    dom.investForm.classList.add('hidden');
    dom.investAlready.classList.add('hidden');
    dom.investBlocked.classList.add('hidden');

    if (!presenter) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent = 'Event Presentations Completed';
      dom.blockedMsg.textContent = 'No further presentations are scheduled. Check the Final Results tab.';
      return;
    }

    const existingInv = state.investments.find(
      (i) => i.presenterId === presenter.id && i.investorId === user.id
    );

    if (existingInv) {
      dom.investAlready.classList.remove('hidden');
      dom.alreadyAmount.textContent = CommonUI.formatCoins(existingInv.amount);
      dom.alreadyPresenter.textContent = `${presenter.id} (${presenter.name})`;
      dom.alreadyTime.textContent = CommonUI.formatTime(existingInv.timestamp);
      return;
    }

    if (presenter.id === user.id) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent = 'Self-Investment Prohibited';
      dom.blockedMsg.textContent = 'You are the current presenter. Participants cannot invest in themselves.';
      return;
    }

    if (!isWindowOpen) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent =
        pres.status === STATUS.WAITING ? 'Waiting for Presentation to Start' : 'Investment Window Closed';
      dom.blockedMsg.textContent =
        pres.status === STATUS.WAITING
          ? 'Investments open once the administrator starts the presentation.'
          : 'The investment period (presentation + 30 seconds) has ended for this presenter.';
      return;
    }

    if (user.currentBalance < MockData.MIN_INVESTMENT) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent = 'Insufficient Available Balance';
      dom.blockedMsg.textContent = `Minimum investment is ${MockData.MIN_INVESTMENT} coins. Your available balance is ${CommonUI.formatCoins(user.currentBalance)} coins.`;
      return;
    }

    // Open & eligible to invest
    dom.investForm.classList.remove('hidden');
    dom.invTargetLabel.textContent = `${presenter.id} • ${presenter.name}`;
    dom.invAvailLabel.textContent = CommonUI.formatCoins(user.currentBalance);
  }

  function handleInvestFormSubmit(e) {
    e.preventDefault();
    dom.invErr.textContent = '';

    const state = MockData.loadState();
    syncWindowExpiry(state);
    const user = getCurrentParticipant(state);
    if (!user) return;

    const pres = state.presentation;
    const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);
    const isWindowOpen = pres.status === STATUS.RUNNING || pres.status === STATUS.ADDITIONAL_30S;

    if (!presenter || !isWindowOpen) {
      CommonUI.showToast('Investment window is no longer open.', 'warning');
      renderApp();
      return;
    }

    if (presenter.id === user.id) {
      dom.invErr.textContent = 'You cannot invest in yourself.';
      return;
    }

    const duplicate = state.investments.some(
      (i) => i.presenterId === presenter.id && i.investorId === user.id
    );
    if (duplicate) {
      CommonUI.showToast('You have already invested in this presenter.', 'warning');
      renderApp();
      return;
    }

    const rawVal = dom.invInput.value.trim();
    const amount = Number(rawVal);

    if (!rawVal || Number.isNaN(amount) || !Number.isInteger(amount)) {
      dom.invErr.textContent = 'Please enter a valid whole number of coins.';
      return;
    }
    if (amount < MockData.MIN_INVESTMENT) {
      dom.invErr.textContent = `Minimum investment is ${MockData.MIN_INVESTMENT} coins.`;
      return;
    }
    if (amount > user.currentBalance) {
      dom.invErr.textContent = `Amount exceeds your available balance (${CommonUI.formatCoins(user.currentBalance)} coins).`;
      return;
    }

    pendingInvestmentAmount = amount;
    dom.modalAmount.textContent = CommonUI.formatCoins(amount);
    dom.modalPresenter.textContent = `${presenter.id} (${presenter.name})`;
    dom.modalRemaining.textContent = CommonUI.formatCoins(user.currentBalance - amount);
    CommonUI.openModal(dom.modal);
  }

  function confirmFinalInvestment() {
    if (pendingInvestmentAmount === null) return;
    dom.modalSubmit.disabled = true;

    const state = MockData.loadState();
    syncWindowExpiry(state);
    const user = getCurrentParticipant(state);
    const pres = state.presentation;
    const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);
    const isWindowOpen = pres.status === STATUS.RUNNING || pres.status === STATUS.ADDITIONAL_30S;

    const alreadyInvested = state.investments.some(
      (i) => i.presenterId === pres.currentPresenterId && i.investorId === user.id
    );

    if (
      !user ||
      !presenter ||
      !isWindowOpen ||
      alreadyInvested ||
      presenter.id === user.id ||
      pendingInvestmentAmount < MockData.MIN_INVESTMENT ||
      pendingInvestmentAmount > user.currentBalance
    ) {
      CommonUI.closeModal(dom.modal);
      dom.modalSubmit.disabled = false;
      pendingInvestmentAmount = null;
      CommonUI.showToast('Unable to complete investment. Window closed or invalid state.', 'danger');
      renderApp();
      return;
    }

    // Record immutable transaction
    state.investments.push({
      id: `INV-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      presenterId: presenter.id,
      presenterName: presenter.name,
      investorId: user.id,
      investorName: user.name,
      amount: pendingInvestmentAmount,
      timestamp: new Date().toISOString(),
      status: 'Confirmed',
      rewardEarned: 0
    });

    // Deduct coins via modular accounting helper
    Calculations.applyInvestmentDebit(user, pendingInvestmentAmount);

    MockData.saveState(state);
    CommonUI.closeModal(dom.modal);
    dom.modalSubmit.disabled = false;
    dom.invInput.value = '';
    CommonUI.showToast(
      `Invested ${CommonUI.formatCoins(pendingInvestmentAmount)} coins in ${presenter.id}.`,
      'success'
    );
    pendingInvestmentAmount = null;
    renderApp();
  }

  function renderHistory(state, user) {
    const mine = state.investments
      .filter((i) => i.investorId === user.id)
      .slice()
      .reverse();

    if (mine.length === 0) {
      dom.historyTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">You have not made any investments yet.</td></tr>';
      return;
    }

    dom.historyTbody.innerHTML = mine
      .map((inv) => {
        const statusHtml =
          inv.status === 'Settled'
            ? `<span class="badge badge-success">Settled (+${CommonUI.formatCoins(inv.rewardEarned)} reward)</span>`
            : `<span class="badge badge-primary">Confirmed</span>`;

        return `
          <tr>
            <td class="mono">${CommonUI.escapeHtml(inv.presenterId)}</td>
            <td>${CommonUI.escapeHtml(inv.presenterName)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(inv.amount)}</strong> coins</td>
            <td>${CommonUI.formatTime(inv.timestamp)}</td>
            <td>${statusHtml}</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderLeaderboard(state, user) {
    const rows = Calculations.getProvisionalLeaderboard(state.participants);
    dom.leaderboardTag.textContent = state.finalResultsPublished ? 'EVENT COMPLETED' : 'PROVISIONAL RANKINGS';
    dom.leaderboardTag.className = `badge ${state.finalResultsPublished ? 'badge-success' : 'badge-warning'}`;

    dom.leaderboardTbody.innerHTML = rows
      .map((row) => {
        const isMe = row.id === user.id;
        const eligBadge = row.eligible
          ? '<span class="badge badge-success">Eligible</span>'
          : '<span class="badge badge-neutral">Ineligible (0 investments)</span>';

        return `
          <tr class="${isMe ? 'row-highlight' : ''}">
            <td><strong>#${row.rank}</strong></td>
            <td class="mono">${CommonUI.escapeHtml(row.id)}</td>
            <td>${CommonUI.escapeHtml(row.name)} ${isMe ? '<span class="badge badge-primary">You</span>' : ''}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(row.currentBalance)}</strong></td>
            <td>${eligBadge}</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderFinalResults(state, user) {
    if (!state.finalResultsPublished) {
      dom.resultsPending.classList.remove('hidden');
      dom.resultsPublished.classList.add('hidden');
      return;
    }

    dom.resultsPending.classList.add('hidden');
    dom.resultsPublished.classList.remove('hidden');

    const topTen = Calculations.getFinalTopTen(state.participants);
    const podiumLabels = ['Winner (1st)', 'Runner-Up (2nd)', 'Third Place (3rd)'];

    dom.podiumContainer.innerHTML = topTen
      .slice(0, 3)
      .map((entry, idx) => {
        return `
          <div class="podium-card ${idx === 0 ? 'winner' : ''}">
            <span class="badge ${idx === 0 ? 'badge-primary' : 'badge-neutral'}">${podiumLabels[idx]}</span>
            <h3 class="mt-2">${CommonUI.escapeHtml(entry.name)}</h3>
            <div class="mono" style="font-size: 0.84rem; color: var(--text-muted);">${CommonUI.escapeHtml(entry.id)}</div>
            <div class="mt-4" style="font-size: 1.25rem; font-weight: 700;">
              ${CommonUI.formatCoins(entry.currentBalance)} coins
            </div>
            <div style="font-size: 0.78rem; color: var(--text-muted);">Score: ${CommonUI.escapeHtml(entry.finalScoreLabel)}</div>
          </div>
        `;
      })
      .join('');

    if (topTen.length === 0) {
      dom.finalTbody.innerHTML =
        '<tr><td colspan="6" class="empty-state">No eligible participants qualified for Top 10.</td></tr>';
      return;
    }

    dom.finalTbody.innerHTML = topTen
      .map((row) => {
        const isMe = row.id === user.id;
        return `
          <tr class="${isMe ? 'row-highlight' : ''}">
            <td><strong>#${row.rank}</strong></td>
            <td class="mono">${CommonUI.escapeHtml(row.id)}</td>
            <td>${CommonUI.escapeHtml(row.name)} ${isMe ? '<span class="badge badge-primary">You</span>' : ''}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(row.currentBalance)}</strong></td>
            <td><span class="badge badge-warning">${CommonUI.escapeHtml(row.finalScoreLabel)}</span></td>
            <td><span class="badge badge-success">Eligible</span></td>
          </tr>
        `;
      })
      .join('');
  }

  function bindEvents() {
    CommonUI.bindPasswordToggle('p-toggle-password', 'p-password-input');
    dom.loginForm.addEventListener('submit', handleLogin);
    dom.logoutBtn.addEventListener('click', handleLogout);

    // Profile dropdown
    dom.profileBtn.addEventListener('click', () => {
      const isHidden = dom.profileMenu.classList.toggle('hidden');
      dom.profileBtn.setAttribute('aria-expanded', String(!isHidden));
    });

    document.addEventListener('click', (e) => {
      if (!dom.profileBtn.contains(e.target) && !dom.profileMenu.contains(e.target)) {
        dom.profileMenu.classList.add('hidden');
        dom.profileBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Tabs
    document.querySelectorAll('.p-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        document.querySelectorAll('.p-tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');

        ['live', 'history', 'leaderboard', 'results'].forEach((t) => {
          document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== activeTab);
        });
      });
    });

    // Quick amount chips
    document.querySelectorAll('.chip-btn').forEach((chip) => {
      chip.addEventListener('click', () => {
        dom.invInput.value = chip.dataset.amount;
        dom.invErr.textContent = '';
      });
    });

    // Investment form & modal
    dom.investForm.addEventListener('submit', handleInvestFormSubmit);
    dom.modalCloseX.addEventListener('click', () => CommonUI.closeModal(dom.modal));
    dom.modalCancel.addEventListener('click', () => CommonUI.closeModal(dom.modal));
    dom.modalSubmit.addEventListener('click', confirmFinalInvestment);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !dom.modal.classList.contains('hidden')) {
        CommonUI.closeModal(dom.modal);
      }
    });

    // Real-time cross-tab sync when Admin updates state in another tab
    global.addEventListener('storage', (e) => {
      if (e.key === MockData.STORAGE_KEY) {
        renderApp();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    cacheDOM();
    bindEvents();
    renderApp();
  });
})(window);
