/* ==========================================================================
   PARTICIPANT PORTAL CLIENT CONTROLLER
   Connects exclusively to Express REST APIs, PostgreSQL state & Socket.IO.
   ========================================================================== */

(function (global) {
  'use strict';

  const { AppAPI, CommonUI } = global;

  let activeTab = 'live';
  let socket = null;
  let dashboardState = null;
  let scheduleList = [];
  let resultsState = null;
  let pendingInvestment = null;
  let serverClockOffsetMs = 0;
  let localTimerHandle = null;
  let liveDeadlineEpochMs = null;
  let liveRemainingFallback = 0;
  let livePresStatus = null;

  const dom = {};

  function cacheDOM() {
    dom.loginView = document.getElementById('participant-login-view');
    dom.dashView = document.getElementById('participant-dashboard-view');

    dom.loginForm = document.getElementById('p-login-form');
    dom.idInput = document.getElementById('p-id-input');
    dom.pwInput = document.getElementById('p-password-input');
    dom.idErr = document.getElementById('p-id-error');
    dom.pwErr = document.getElementById('p-password-error');
    dom.loginAlert = document.getElementById('p-login-alert');
    dom.loginBtn = document.getElementById('p-login-btn');

    dom.connPill = document.getElementById('p-conn-pill');
    dom.connText = document.getElementById('p-conn-text');
    dom.hdrName = document.getElementById('hdr-p-name');
    dom.hdrId = document.getElementById('hdr-p-id');
    dom.bannerName = document.getElementById('banner-p-name');
    dom.bannerId = document.getElementById('banner-p-id');
    dom.bannerElig = document.getElementById('banner-elig-badge');
    dom.logoutBtn = document.getElementById('p-logout-btn');

    dom.statAvailable = document.getElementById('stat-available');
    dom.statInitial = document.getElementById('stat-initial');
    dom.statInvested = document.getElementById('stat-invested');
    dom.statCountMeta = document.getElementById('stat-count-meta');
    dom.statRewards = document.getElementById('stat-rewards');

    dom.stageBadge = document.getElementById('stage-status-badge');
    dom.stageAvatar = document.getElementById('stage-presenter-avatar');
    dom.stagePresenterName = document.getElementById('stage-presenter-name');
    dom.stagePresenterId = document.getElementById('stage-presenter-id');
    dom.countdownBox = document.getElementById('stage-countdown-box');
    dom.countdownLabel = document.getElementById('stage-countdown-label');
    dom.countdownVal = document.getElementById('stage-countdown-value');
    dom.pitchTitle = document.getElementById('stage-pitch-title');
    dom.pitchDesc = document.getElementById('stage-pitch-desc');
    dom.windowText = document.getElementById('stage-window-text');
    dom.progressText = document.getElementById('stage-progress-text');
    dom.progressBar = document.getElementById('stage-progress-bar');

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

    dom.historyTbody = document.getElementById('p-history-tbody');
    dom.transactionsTbody = document.getElementById('p-transactions-tbody');
    dom.scheduleTbody = document.getElementById('p-schedule-tbody');

    dom.resultsPending = document.getElementById('p-results-pending');
    dom.resultsPublished = document.getElementById('p-results-published');
    dom.provisionalTbody = document.getElementById('p-provisional-tbody');
    dom.podiumContainer = document.getElementById('p-podium-container');
    dom.finalTbody = document.getElementById('p-final-tbody');

    dom.modal = document.getElementById('invest-confirm-modal');
    dom.modalTitle = document.getElementById('modal-inv-title');
    dom.modalPresenter = document.getElementById('modal-inv-presenter');
    dom.modalAmount = document.getElementById('modal-inv-amount');
    dom.modalRemaining = document.getElementById('modal-inv-remaining');
    dom.modalCloseX = document.getElementById('confirm-close-x');
    dom.modalCancel = document.getElementById('confirm-cancel-btn');
    dom.modalSubmit = document.getElementById('confirm-submit-btn');
  }

  function switchTab(tabName) {
    activeTab = tabName;
    document.querySelectorAll('.p-tab-btn, .p-mobile-nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === activeTab);
    });
    ['live', 'wallet', 'presentations', 'results'].forEach((t) => {
      document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== activeTab);
    });
  }

  function updateCountdownVisual() {
    dom.countdownBox.classList.remove('is-urgent');

    if (livePresStatus === 'PAUSED') {
      dom.countdownLabel.textContent = 'Paused';
      dom.countdownVal.textContent = CommonUI.formatCountdown(liveRemainingFallback);
      return;
    }

    if (livePresStatus === 'ACTIVE' || livePresStatus === 'UNDERSTANDING') {
      let rem = liveRemainingFallback;
      if (liveDeadlineEpochMs) {
        const estimatedServerNow = Date.now() + serverClockOffsetMs;
        rem = Math.max(0, Math.ceil((liveDeadlineEpochMs - estimatedServerNow) / 1000));
      }
      if (livePresStatus === 'UNDERSTANDING') {
        dom.countdownBox.classList.add('is-urgent');
        dom.countdownLabel.textContent = '30s Window';
      } else {
        dom.countdownLabel.textContent = 'Remaining';
      }
      dom.countdownVal.textContent = CommonUI.formatCountdown(rem);
      return;
    }

    dom.countdownLabel.textContent = 'Timer';
    dom.countdownVal.textContent = '--:--';
  }

  function renderDashboard() {
    if (!dashboardState) return;
    const { user, wallet, event, alreadyInvestedInCurrent, investments, transactions } = dashboardState;
    const { counts, currentPresentation, settings, serverTimeEpochMs } = event;

    if (serverTimeEpochMs) {
      serverClockOffsetMs = serverTimeEpochMs - Date.now();
    }

    // Header & Wallet
    dom.hdrName.textContent = user.fullName;
    dom.hdrId.textContent = user.participantId;
    dom.bannerName.textContent = user.fullName;
    dom.bannerId.textContent = user.participantId;

    dom.bannerElig.textContent = wallet.eligibleForTop10
      ? 'Top 10 Eligible'
      : 'Invest once to qualify';
    dom.bannerElig.className = `badge ${wallet.eligibleForTop10 ? 'badge-success' : 'badge-warning'}`;

    dom.statAvailable.textContent = CommonUI.formatCoins(wallet.currentBalance);
    dom.statInitial.textContent = CommonUI.formatCoins(wallet.initialBalance);
    dom.statInvested.textContent = CommonUI.formatCoins(wallet.totalInvested);
    dom.statCountMeta.textContent = `${wallet.investmentCount} confirmed investment(s)`;
    dom.statRewards.textContent = CommonUI.formatCoins(wallet.totalRewards);

    // Stage
    const totalPres = counts.totalPresentations || 0;
    const compPres = counts.completedPresentations || 0;
    dom.progressText.textContent = `${compPres} / ${totalPres} completed`;
    dom.progressBar.style.width = totalPres > 0 ? `${Math.round((compPres / totalPres) * 100)}%` : '0%';

    if (currentPresentation) {
      livePresStatus = currentPresentation.status;
      liveDeadlineEpochMs = currentPresentation.deadline
        ? new Date(currentPresentation.deadline).getTime()
        : null;
      liveRemainingFallback = currentPresentation.remainingSeconds || 0;

      dom.stageBadge.textContent = CommonUI.getPhaseLabel(currentPresentation.status);
      dom.stageBadge.className = `badge ${CommonUI.getPhaseBadgeClass(currentPresentation.status)}`;
      dom.stageAvatar.textContent = currentPresentation.presenterParticipantId;
      dom.stagePresenterName.textContent = currentPresentation.presenterName;
      dom.stagePresenterId.textContent = currentPresentation.presenterParticipantId;
      dom.pitchTitle.textContent = currentPresentation.title;
      dom.pitchDesc.textContent = currentPresentation.description || 'No description provided.';
      dom.windowText.textContent = currentPresentation.investmentOpen ? 'OPEN NOW' : 'CLOSED';
      dom.windowText.style.color = currentPresentation.investmentOpen ? 'var(--success)' : 'var(--danger)';
    } else {
      livePresStatus = null;
      liveDeadlineEpochMs = null;
      liveRemainingFallback = 0;

      dom.stageBadge.textContent = settings.eventStatus === 'COMPLETED' ? 'EVENT COMPLETED' : 'STANDBY';
      dom.stageBadge.className = 'badge badge-neutral';
      dom.stageAvatar.textContent = '—';
      dom.stagePresenterName.textContent =
        settings.eventStatus === 'COMPLETED' ? 'All Presentations Finished' : 'No Active Presentation';
      dom.stagePresenterId.textContent = '—';
      dom.pitchTitle.textContent = '—';
      dom.pitchDesc.textContent =
        settings.eventStatus === 'COMPLETED'
          ? 'Check the Results & Top 10 tab once the administrator publishes final standings.'
          : 'Waiting for an administrator to start the next presentation.';
      dom.windowText.textContent = 'CLOSED';
      dom.windowText.style.color = 'var(--text-muted)';
    }

    updateCountdownVisual();

    // Investment Panel State
    dom.investForm.classList.add('hidden');
    dom.investAlready.classList.add('hidden');
    dom.investBlocked.classList.add('hidden');

    if (!currentPresentation) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent = 'No Active Presentation';
      dom.blockedMsg.textContent = 'Investments open when the administrator starts a presentation.';
    } else if (alreadyInvestedInCurrent) {
      dom.investAlready.classList.remove('hidden');
      dom.alreadyAmount.textContent = CommonUI.formatCoins(alreadyInvestedInCurrent.amount);
      dom.alreadyPresenter.textContent = `${currentPresentation.presenterParticipantId} (${currentPresentation.presenterName})`;
      dom.alreadyTime.textContent = CommonUI.formatTime(alreadyInvestedInCurrent.createdAt);
    } else if (currentPresentation.presenterUserId === user.id) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent = 'Self-Investment Prohibited';
      dom.blockedMsg.textContent = 'You are the presenter for this pitch and cannot invest in your own presentation.';
    } else if (!currentPresentation.investmentOpen) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent = `Investments Closed (${CommonUI.getPhaseLabel(currentPresentation.status)})`;
      dom.blockedMsg.textContent =
        currentPresentation.status === 'PAUSED'
          ? 'This presentation is currently paused by the administrator.'
          : 'Investments are only accepted during the authorized presentation and understanding periods.';
    } else if (wallet.currentBalance < settings.minInvestment) {
      dom.investBlocked.classList.remove('hidden');
      dom.blockedTitle.textContent = 'Insufficient Balance';
      dom.blockedMsg.textContent = `Minimum investment is ${settings.minInvestment} coins. Your remaining balance is ${CommonUI.formatCoins(wallet.currentBalance)} coins.`;
    } else {
      dom.investForm.classList.remove('hidden');
      dom.invTargetLabel.textContent = `${currentPresentation.presenterParticipantId} • ${currentPresentation.presenterName}`;
      dom.invAvailLabel.textContent = CommonUI.formatCoins(wallet.currentBalance);
    }

    // Investment History Table
    if (!investments || investments.length === 0) {
      dom.historyTbody.innerHTML =
        '<tr><td colspan="6" class="empty-state">You have not made any investments yet.</td></tr>';
    } else {
      dom.historyTbody.innerHTML = investments
        .map(
          (inv) => `
          <tr>
            <td class="mono">#${inv.presentationOrder}</td>
            <td>
              <strong>${CommonUI.escapeHtml(inv.presentationTitle)}</strong>
              <div style="font-size:0.78rem; color:var(--text-muted);">${CommonUI.escapeHtml(inv.presenterParticipantId)} • ${CommonUI.escapeHtml(inv.presenterName)}</div>
            </td>
            <td class="text-right"><strong>${CommonUI.formatCoins(inv.amount)}</strong></td>
            <td class="text-right">${inv.status === 'SETTLED' ? `<strong style="color:var(--success);">+${CommonUI.formatCoins(inv.rewardAmount)}</strong>` : '—'}</td>
            <td>${CommonUI.formatTime(inv.createdAt)}</td>
            <td><span class="badge ${inv.status === 'SETTLED' ? 'badge-success' : 'badge-primary'}">${CommonUI.escapeHtml(inv.status)}</span></td>
          </tr>
        `
        )
        .join('');
    }

    // Wallet Ledger Table
    if (!transactions || transactions.length === 0) {
      dom.transactionsTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">No wallet transactions recorded yet.</td></tr>';
    } else {
      dom.transactionsTbody.innerHTML = transactions
        .map((tx) => {
          const isDebit = tx.transactionType === 'INVESTMENT_DEBIT';
          return `
            <tr>
              <td><span class="badge ${isDebit ? 'badge-warning' : 'badge-success'}">${CommonUI.escapeHtml(tx.transactionType)}</span></td>
              <td>${CommonUI.escapeHtml(tx.description)}</td>
              <td class="text-right" style="color:${isDebit ? 'var(--danger)' : 'var(--success)'}; font-weight:700;">
                ${isDebit ? '-' : '+'}${CommonUI.formatCoins(tx.amount)}
              </td>
              <td class="text-right"><strong>${CommonUI.formatCoins(tx.balanceAfter)}</strong></td>
              <td>${CommonUI.formatTime(tx.createdAt)}</td>
            </tr>
          `;
        })
        .join('');
    }
  }

  function renderSchedule() {
    if (!scheduleList || scheduleList.length === 0) {
      dom.scheduleTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">No presentations have been scheduled yet.</td></tr>';
      return;
    }

    dom.scheduleTbody.innerHTML = scheduleList
      .map(
        (p) => `
        <tr>
          <td class="mono"><strong>#${p.presentationOrder}</strong></td>
          <td>
            <strong>${CommonUI.escapeHtml(p.title)}</strong>
            <div style="font-size:0.78rem; color:var(--text-muted);">${CommonUI.escapeHtml(p.description || '')}</div>
          </td>
          <td>${CommonUI.escapeHtml(p.presenterParticipantId)} • ${CommonUI.escapeHtml(p.presenterName)}</td>
          <td>${p.durationSeconds}s + ${p.understandingPeriodSeconds}s</td>
          <td><span class="badge ${CommonUI.getPhaseBadgeClass(p.status)}">${CommonUI.escapeHtml(CommonUI.getPhaseLabel(p.status))}</span></td>
        </tr>
      `
      )
      .join('');
  }

  function renderResults() {
    if (!resultsState || !dashboardState) return;
    const myPid = dashboardState.user.participantId;

    if (!resultsState.published) {
      dom.resultsPending.classList.remove('hidden');
      dom.resultsPublished.classList.add('hidden');

      const standings = resultsState.provisionalStandings || [];
      if (standings.length === 0) {
        dom.provisionalTbody.innerHTML =
          '<tr><td colspan="5" class="empty-state">No active participants yet.</td></tr>';
      } else {
        dom.provisionalTbody.innerHTML = standings
          .map(
            (row) => `
            <tr class="${row.participantId === myPid ? 'row-highlight' : ''}">
              <td><strong>#${row.rank}</strong></td>
              <td class="mono">${CommonUI.escapeHtml(row.participantId)}</td>
              <td>${CommonUI.escapeHtml(row.fullName)} ${row.participantId === myPid ? '<span class="badge badge-primary">You</span>' : ''}</td>
              <td class="text-right"><strong>${CommonUI.formatCoins(row.remainingBalance)}</strong></td>
              <td><span class="badge ${row.eligible ? 'badge-success' : 'badge-neutral'}">${row.eligible ? 'Eligible' : '0 investments'}</span></td>
            </tr>
          `
          )
          .join('');
      }
      return;
    }

    dom.resultsPending.classList.add('hidden');
    dom.resultsPublished.classList.remove('hidden');

    const topTen = resultsState.topTen || [];
    const labels = ['1st Place', '2nd Place', '3rd Place'];

    dom.podiumContainer.innerHTML = topTen
      .slice(0, 3)
      .map(
        (entry, idx) => `
        <div class="podium-card ${entry.rank === 1 ? 'winner' : ''}">
          <span class="badge ${entry.rank === 1 ? 'badge-primary' : 'badge-neutral'}">Rank #${entry.rank} • ${labels[idx]}</span>
          <h3 class="mt-2">${CommonUI.escapeHtml(entry.fullName)}</h3>
          <div class="mono" style="font-size:0.84rem; color:var(--text-muted);">${CommonUI.escapeHtml(entry.participantId)}</div>
          <div class="mt-3" style="font-size:1.25rem; font-weight:700;">${CommonUI.formatCoins(entry.remainingBalance)} coins</div>
          <div style="font-size:0.8rem; color:var(--text-muted);">Total invested: ${CommonUI.formatCoins(entry.totalInvested)}</div>
        </div>
      `
      )
      .join('');

    if (topTen.length === 0) {
      dom.finalTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">No eligible participants qualified for Top 10.</td></tr>';
    } else {
      dom.finalTbody.innerHTML = topTen
        .map(
          (row) => `
          <tr class="${row.participantId === myPid ? 'row-highlight' : ''}">
            <td><strong>#${row.rank}</strong></td>
            <td class="mono">${CommonUI.escapeHtml(row.participantId)}</td>
            <td>${CommonUI.escapeHtml(row.fullName)} ${row.participantId === myPid ? '<span class="badge badge-primary">You</span>' : ''}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(row.remainingBalance)}</strong></td>
            <td class="text-right">${CommonUI.formatCoins(row.totalInvested)}</td>
          </tr>
        `
        )
        .join('');
    }
  }

  async function refreshAllData() {
    try {
      const [dash, presRes, resData] = await Promise.all([
        AppAPI.apiRequest('/api/participants/me/dashboard'),
        AppAPI.apiRequest('/api/presentations'),
        AppAPI.apiRequest('/api/results')
      ]);
      dashboardState = dash;
      scheduleList = presRes.presentations || [];
      resultsState = resData;
      renderDashboard();
      renderSchedule();
      renderResults();
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        showLoginView();
      }
    }
  }

  function setupSocket() {
    if (socket) {
      socket.disconnect();
      socket = null;
    }

    socket = AppAPI.connectSocket({
      onConnect: () => {
        CommonUI.setConnPill(dom.connPill, dom.connText, true);
        refreshAllData();
      },
      onDisconnect: () => {
        CommonUI.setConnPill(dom.connPill, dom.connText, false);
      },
      onReconnect: () => {
        CommonUI.setConnPill(dom.connPill, dom.connText, true);
        refreshAllData();
      }
    });

    if (!socket) return;

    socket.on('timer:tick', (tick) => {
      if (!dashboardState?.event?.currentPresentation) return;
      if (dashboardState.event.currentPresentation.id !== tick.presentationId) return;

      if (tick.serverTimeEpochMs) {
        serverClockOffsetMs = tick.serverTimeEpochMs - Date.now();
      }
      livePresStatus = tick.status;
      liveDeadlineEpochMs = tick.deadlineEpochMs || null;
      liveRemainingFallback = tick.remainingSeconds || 0;
      updateCountdownVisual();
    });

    const refreshOnEvent = () => refreshAllData();

    socket.on('event:statusChanged', refreshOnEvent);
    socket.on('presentation:started', () => {
      CommonUI.showToast('New presentation started!', 'info');
      refreshAllData();
    });
    socket.on('presentation:paused', () => {
      CommonUI.showToast('Presentation paused by administrator.', 'warning');
      refreshAllData();
    });
    socket.on('presentation:resumed', () => {
      CommonUI.showToast('Presentation resumed.', 'info');
      refreshAllData();
    });
    socket.on('presentation:understanding', () => {
      CommonUI.showToast('30-second closing understanding window started!', 'warning');
      refreshAllData();
    });
    socket.on('presentation:ended', () => {
      CommonUI.showToast('Investment window closed for this presentation.', 'info');
      refreshAllData();
    });
    socket.on('presentation:completed', () => {
      CommonUI.showToast('Presentation settled and 75%/25% rewards credited!', 'success');
      refreshAllData();
    });
    socket.on('wallet:updated', () => {
      refreshAllData();
    });
    socket.on('results:published', () => {
      CommonUI.showToast('Official Final Top 10 results have been published!', 'success');
      refreshAllData();
    });
    socket.on('account:statusChanged', (payload) => {
      if (payload.accountStatus !== 'ACTIVE') {
        CommonUI.showToast('Your account status changed. Signing out.', 'danger');
        handleLogout();
      } else {
        refreshAllData();
      }
    });
  }

  function showDashboardView() {
    dom.loginView.classList.add('hidden');
    dom.dashView.classList.remove('hidden');
    if (!localTimerHandle) {
      localTimerHandle = setInterval(updateCountdownVisual, 500);
    }
    setupSocket();
    refreshAllData();
  }

  function showLoginView() {
    dom.dashView.classList.add('hidden');
    dom.loginView.classList.remove('hidden');
    if (localTimerHandle) {
      clearInterval(localTimerHandle);
      localTimerHandle = null;
    }
    if (socket) {
      socket.disconnect();
      socket = null;
    }
  }

  async function checkSession() {
    try {
      const data = await AppAPI.apiRequest('/api/auth/me');
      if (data.user && data.user.role === 'PARTICIPANT') {
        showDashboardView();
      } else {
        showLoginView();
      }
    } catch (_err) {
      showLoginView();
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    dom.idErr.textContent = '';
    dom.pwErr.textContent = '';
    dom.loginAlert.classList.add('hidden');

    const identifier = dom.idInput.value.trim();
    const password = dom.pwInput.value;

    let valid = true;
    if (!identifier) {
      dom.idErr.textContent = 'Participant ID or email is required.';
      valid = false;
    }
    if (!password) {
      dom.pwErr.textContent = 'Password is required.';
      valid = false;
    }
    if (!valid) return;

    dom.loginBtn.disabled = true;
    dom.loginBtn.textContent = 'Signing in...';

    try {
      const res = await AppAPI.apiRequest('/api/auth/login/participant', {
        method: 'POST',
        body: { identifier, password }
      });
      CommonUI.showToast(`Welcome, ${res.user.fullName}`, 'success');
      showDashboardView();
    } catch (err) {
      dom.loginAlert.textContent = err.message;
      dom.loginAlert.classList.remove('hidden');
    } finally {
      dom.loginBtn.disabled = false;
      dom.loginBtn.textContent = 'Sign In';
    }
  }

  async function handleLogout() {
    try {
      await AppAPI.apiRequest('/api/auth/logout', { method: 'POST' });
    } catch (_err) {
      // Ignore logout network error
    }
    dom.loginForm.reset();
    dashboardState = null;
    showLoginView();
  }

  function handleInvestSubmit(e) {
    e.preventDefault();
    dom.invErr.textContent = '';

    if (!dashboardState?.event?.currentPresentation) return;
    const pres = dashboardState.event.currentPresentation;
    const balance = dashboardState.wallet.currentBalance;
    const minInv = dashboardState.event.settings.minInvestment;
    const raw = dom.invInput.value.trim();

    if (!/^\d+$/.test(raw)) {
      dom.invErr.textContent = 'Enter a positive whole number of coins (no decimals).';
      return;
    }

    const amount = Number.parseInt(raw, 10);
    if (amount < minInv) {
      dom.invErr.textContent = `Minimum investment is ${minInv} coins.`;
      return;
    }
    if (amount > balance) {
      dom.invErr.textContent = `Exceeds available balance (${CommonUI.formatCoins(balance)} coins).`;
      return;
    }

    pendingInvestment = { presentationId: pres.id, amount };
    dom.modalTitle.textContent = pres.title;
    dom.modalPresenter.textContent = `${pres.presenterParticipantId} (${pres.presenterName})`;
    dom.modalAmount.textContent = `${CommonUI.formatCoins(amount)} coins`;
    dom.modalRemaining.textContent = `${CommonUI.formatCoins(balance - amount)} coins`;
    CommonUI.openModal(dom.modal);
  }

  async function confirmInvestment() {
    if (!pendingInvestment) return;
    dom.modalSubmit.disabled = true;
    dom.modalSubmit.textContent = 'Submitting...';

    try {
      await AppAPI.apiRequest('/api/investments', {
        method: 'POST',
        body: {
          presentationId: pendingInvestment.presentationId,
          amount: pendingInvestment.amount,
          confirmed: true
        }
      });
      CommonUI.closeModal(dom.modal);
      dom.invInput.value = '';
      CommonUI.showToast(
        `Invested ${CommonUI.formatCoins(pendingInvestment.amount)} coins successfully!`,
        'success'
      );
      pendingInvestment = null;
      await refreshAllData();
    } catch (err) {
      CommonUI.closeModal(dom.modal);
      CommonUI.showToast(err.message, 'danger');
      pendingInvestment = null;
      await refreshAllData();
    } finally {
      dom.modalSubmit.disabled = false;
      dom.modalSubmit.textContent = 'Confirm Final Investment';
    }
  }

  function bindEvents() {
    CommonUI.bindPasswordToggle('p-toggle-password', 'p-password-input');
    dom.loginForm.addEventListener('submit', handleLogin);
    dom.logoutBtn.addEventListener('click', handleLogout);

    document.querySelectorAll('.p-tab-btn, .p-mobile-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('.chip-btn').forEach((chip) => {
      chip.addEventListener('click', () => {
        dom.invInput.value = chip.dataset.amount;
        dom.invErr.textContent = '';
      });
    });

    dom.investForm.addEventListener('submit', handleInvestSubmit);
    dom.modalCloseX.addEventListener('click', () => CommonUI.closeModal(dom.modal));
    dom.modalCancel.addEventListener('click', () => CommonUI.closeModal(dom.modal));
    dom.modalSubmit.addEventListener('click', confirmInvestment);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !dom.modal.classList.contains('hidden')) {
        CommonUI.closeModal(dom.modal);
      }
    });

    // Authoritative recovery on mobile screen wake-up or Wi-Fi reconnection
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && dashboardState) {
        refreshAllData();
      }
    });
    global.addEventListener('online', () => {
      if (dashboardState) refreshAllData();
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    cacheDOM();
    bindEvents();
    checkSession();
  });
})(window);
