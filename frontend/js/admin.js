/* ==========================================================================
   ADMINISTRATOR CONSOLE CONTROLLER
   Connects exclusively to Express REST APIs, PostgreSQL state & Socket.IO.
   ========================================================================== */

(function (global) {
  'use strict';

  const { AppAPI, CommonUI } = global;

  const SECTION_TITLES = {
    overview: 'Dashboard Overview',
    presentations: 'Presentations & Live Monitoring',
    participants: 'Participant Management',
    results: 'Final Top 10 Results',
    audit: 'Administrator Audit Logs',
    settings: 'Event Settings'
  };

  let activeSection = 'overview';
  let socket = null;
  let currentAdmin = null;
  let overviewData = null;
  let presentations = [];
  let participants = [];
  let selectedPresId = null;
  let liveInvestments = [];
  let selectedDistribution = null;
  let resultsPreview = null;
  let auditLogs = [];

  let serverClockOffsetMs = 0;
  let localTimerHandle = null;
  let liveDeadlineEpochMs = null;
  let liveRemainingFallback = 0;
  let livePresStatus = null;

  const dom = {};

  function cacheDOM() {
    dom.loginView = document.getElementById('admin-login-view');
    dom.dashView = document.getElementById('admin-dashboard-view');

    dom.loginForm = document.getElementById('a-login-form');
    dom.emailInput = document.getElementById('a-email-input');
    dom.pwInput = document.getElementById('a-password-input');
    dom.emailErr = document.getElementById('a-email-error');
    dom.pwErr = document.getElementById('a-password-error');
    dom.loginAlert = document.getElementById('a-login-alert');
    dom.loginBtn = document.getElementById('a-login-btn');

    dom.sidebar = document.getElementById('admin-sidebar');
    dom.sidebarBackdrop = document.getElementById('sidebar-backdrop');
    dom.collapseBtn = document.getElementById('sidebar-collapse-btn');
    dom.mobileMenuBtn = document.getElementById('mobile-menu-btn');
    dom.adminName = document.getElementById('sidebar-admin-name');
    dom.adminEmail = document.getElementById('sidebar-admin-email');
    dom.topbarTitle = document.getElementById('topbar-page-title');
    dom.topbarEventBadge = document.getElementById('topbar-event-badge');
    dom.connPill = document.getElementById('a-conn-pill');
    dom.connText = document.getElementById('a-conn-text');
    dom.refreshBtn = document.getElementById('admin-refresh-btn');
    dom.logoutBtn = document.getElementById('admin-logout-btn');

    dom.ovPendingBanner = document.getElementById('ov-pending-banner');
    dom.ovPendingCount = document.getElementById('ov-pending-count');
    dom.ovGotoParts = document.getElementById('ov-goto-participants-btn');
    dom.ovTotalParts = document.getElementById('ov-total-participants');
    dom.ovActiveParts = document.getElementById('ov-active-participants');
    dom.ovConnected = document.getElementById('ov-connected-count');
    dom.ovPresProgress = document.getElementById('ov-presentations-progress');
    dom.ovCurrentPres = document.getElementById('ov-current-presenter');
    dom.ovCurrentPhase = document.getElementById('ov-current-phase');
    dom.ovCoinsInvested = document.getElementById('ov-coins-invested');
    dom.ovInvCount = document.getElementById('ov-investments-count');
    dom.ovRecentTbody = document.getElementById('ov-recent-tbody');

    dom.ctrlBadge = document.getElementById('ctrl-status-badge');
    dom.ctrlSelect = document.getElementById('ctrl-pres-select');
    dom.ctrlTitle = document.getElementById('ctrl-pres-title');
    dom.ctrlPresenter = document.getElementById('ctrl-presenter-label');
    dom.ctrlTimer = document.getElementById('ctrl-timer-display');
    dom.btnStart = document.getElementById('btn-start-pres');
    dom.btnPause = document.getElementById('btn-pause-pres');
    dom.btnResume = document.getElementById('btn-resume-pres');
    dom.btnUnderstanding = document.getElementById('btn-understanding-pres');
    dom.btnEnd = document.getElementById('btn-end-pres');
    dom.btnComplete = document.getElementById('btn-complete-pres');
    dom.btnNext = document.getElementById('btn-next-pres');

    dom.monConnectedBadge = document.getElementById('mon-connected-badge');
    dom.monTotalCoins = document.getElementById('mon-total-coins');
    dom.monInvestorCount = document.getElementById('mon-investor-count');
    dom.monTimeLeft = document.getElementById('mon-time-left');
    dom.monSearch = document.getElementById('mon-search-input');
    dom.monTbody = document.getElementById('mon-transactions-tbody');

    dom.distBadge = document.getElementById('dist-status-badge');
    dom.distTotalPool = document.getElementById('dist-total-pool');
    dom.distPresenterShare = document.getElementById('dist-presenter-share');
    dom.distInvestorPool = document.getElementById('dist-investor-pool');
    dom.distTbody = document.getElementById('dist-allocations-tbody');

    dom.btnOpenCreatePres = document.getElementById('btn-open-create-pres');
    dom.presTableTbody = document.getElementById('admin-pres-table-tbody');

    dom.btnApproveAll = document.getElementById('btn-approve-all-pending');
    dom.btnOpenCreatePart = document.getElementById('btn-open-create-part');
    dom.partSearch = document.getElementById('part-search-input');
    dom.partFilter = document.getElementById('part-status-filter');
    dom.partCountLabel = document.getElementById('part-count-label');
    dom.partTbody = document.getElementById('admin-participants-tbody');

    dom.btnPublishFinal = document.getElementById('btn-publish-final');
    dom.finalReadiness = document.getElementById('final-readiness-msg');
    dom.finalPubBadge = document.getElementById('final-pub-badge');
    dom.finalTbody = document.getElementById('admin-final-tbody');

    dom.auditTbody = document.getElementById('admin-audit-tbody');

    dom.settingsForm = document.getElementById('settings-form');
    dom.setTitle = document.getElementById('set-title');
    dom.setDesc = document.getElementById('set-desc');
    dom.setDuration = document.getElementById('set-duration');
    dom.setUnderstanding = document.getElementById('set-understanding');
    dom.setAutoApprove = document.getElementById('set-auto-approve');
    dom.setOpenActive = document.getElementById('set-open-active');
    dom.setOpenUnderstanding = document.getElementById('set-open-understanding');

    dom.presModal = document.getElementById('pres-form-modal');
    dom.presModalTitle = document.getElementById('pres-modal-title');
    dom.presModalForm = document.getElementById('pres-modal-form');
    dom.pmId = document.getElementById('pm-id');
    dom.pmPresenter = document.getElementById('pm-presenter');
    dom.pmTitle = document.getElementById('pm-title');
    dom.pmDesc = document.getElementById('pm-desc');
    dom.pmOrder = document.getElementById('pm-order');
    dom.pmDuration = document.getElementById('pm-duration');
    dom.pmUnderstanding = document.getElementById('pm-understanding');
    dom.pmError = document.getElementById('pm-error');

    dom.createPartModal = document.getElementById('create-part-modal');
    dom.createPartForm = document.getElementById('create-part-form');
    dom.cpFullname = document.getElementById('cp-fullname');
    dom.cpPid = document.getElementById('cp-pid');
    dom.cpDept = document.getElementById('cp-dept');
    dom.cpEmail = document.getElementById('cp-email');
    dom.cpPassword = document.getElementById('cp-password');
    dom.cpActivate = document.getElementById('cp-activate');
    dom.cpError = document.getElementById('cp-error');

    dom.detailModal = document.getElementById('part-detail-modal');
    dom.detailBody = document.getElementById('detail-modal-body');
  }

  function switchSection(sec) {
    activeSection = sec;
    document.querySelectorAll('.nav-item').forEach((n) => {
      n.classList.toggle('active', n.dataset.section === activeSection);
    });
    Object.keys(SECTION_TITLES).forEach((s) => {
      document.getElementById(`section-${s}`).classList.toggle('hidden', s !== activeSection);
    });
    dom.topbarTitle.textContent = SECTION_TITLES[activeSection];
    dom.sidebar.classList.remove('mobile-open');
    dom.sidebarBackdrop.classList.remove('open');
  }

  function updateCountdownVisual() {
    const selected = presentations.find((p) => p.id === selectedPresId) || null;
    if (!selected) {
      dom.ctrlTimer.textContent = '--:--';
      dom.monTimeLeft.textContent = '--:--';
      return;
    }

    let text = '--:--';
    if (selected.status === 'PAUSED') {
      text = CommonUI.formatCountdown(selected.remainingSecondsWhenPaused || 0);
    } else if (selected.status === 'ACTIVE' || selected.status === 'UNDERSTANDING') {
      if (livePresStatus === selected.status && liveDeadlineEpochMs) {
        const estimatedNow = Date.now() + serverClockOffsetMs;
        text = CommonUI.formatCountdown(Math.ceil((liveDeadlineEpochMs - estimatedNow) / 1000));
      } else {
        text = CommonUI.formatCountdown(selected.remainingSeconds || liveRemainingFallback || 0);
      }
    }

    dom.ctrlTimer.textContent = text;
    dom.monTimeLeft.textContent = text;
  }

  function renderOverview() {
    if (!overviewData) return;
    const { settings, counts, currentPresentation, investmentMetrics, connected, recentActivities } = overviewData;

    dom.topbarEventBadge.textContent = settings.eventStatus;
    dom.topbarEventBadge.className = `badge ${
      settings.eventStatus === 'LIVE'
        ? 'badge-success'
        : settings.eventStatus === 'COMPLETED'
        ? 'badge-primary'
        : 'badge-neutral'
    }`;

    const pendingCount = counts.pendingParticipants || 0;
    dom.ovPendingBanner.classList.toggle('hidden', pendingCount === 0);
    dom.ovPendingCount.textContent = String(pendingCount);

    dom.ovTotalParts.textContent = CommonUI.formatCoins(counts.totalParticipants);
    dom.ovActiveParts.textContent = `${counts.activeParticipants} active • ${pendingCount} pending`;
    dom.ovConnected.textContent = CommonUI.formatCoins(connected.connectedParticipants || 0);
    dom.monConnectedBadge.textContent = `${connected.connectedParticipants || 0} online`;
    dom.ovPresProgress.textContent = `${counts.completedPresentations} / ${counts.totalPresentations}`;

    if (currentPresentation) {
      dom.ovCurrentPres.textContent = `${currentPresentation.presenterParticipantId} • ${currentPresentation.title}`;
      dom.ovCurrentPhase.textContent = CommonUI.getPhaseLabel(currentPresentation.status);
    } else {
      dom.ovCurrentPres.textContent = settings.eventStatus === 'COMPLETED' ? 'All Completed' : 'None Active';
      dom.ovCurrentPhase.textContent = settings.eventStatus;
    }

    dom.ovCoinsInvested.textContent = CommonUI.formatCoins(investmentMetrics.totalCoinsInvested);
    dom.ovInvCount.textContent = `${investmentMetrics.totalInvestmentsCount} transaction(s)`;

    if (!recentActivities || recentActivities.length === 0) {
      dom.ovRecentTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">No investments recorded yet.</td></tr>';
    } else {
      dom.ovRecentTbody.innerHTML = recentActivities
        .map(
          (a) => `
          <tr>
            <td><strong>${CommonUI.escapeHtml(a.investorParticipantId)}</strong> — ${CommonUI.escapeHtml(a.investorName)}</td>
            <td>${CommonUI.escapeHtml(a.presentationTitle)}</td>
            <td class="mono">${CommonUI.escapeHtml(a.presenterParticipantId)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(a.amount)}</strong></td>
            <td>${CommonUI.formatTime(a.createdAt)}</td>
          </tr>
        `
        )
        .join('');
    }
  }

  function renderPresentationsSection() {
    // Select default presentation if none chosen or missing
    const activeInQueue = presentations.find((p) =>
      ['ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED'].includes(p.status)
    );
    const activePointerId = overviewData?.settings?.activePresentationId;
    if (!selectedPresId || !presentations.some((p) => p.id === selectedPresId)) {
      selectedPresId =
        activeInQueue?.id ||
        (activePointerId && presentations.some((p) => p.id === activePointerId) ? activePointerId : null) ||
        presentations[0]?.id ||
        null;
    }

    if (presentations.length === 0) {
      dom.ctrlSelect.innerHTML = '<option value="">No presentations created yet</option>';
      dom.ctrlSelect.disabled = true;
    } else {
      dom.ctrlSelect.disabled = false;
      dom.ctrlSelect.innerHTML = presentations
        .map(
          (p) =>
            `<option value="${p.id}" ${p.id === selectedPresId ? 'selected' : ''}>#${p.presentationOrder} — ${CommonUI.escapeHtml(p.title)} (${CommonUI.escapeHtml(p.presenterParticipantId)}) [${p.status}]</option>`
        )
        .join('');
    }

    const selected = presentations.find((p) => p.id === selectedPresId) || null;
    const statusOrder = ['WAITING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED', 'COMPLETED'];
    const activeStepIdx = selected ? statusOrder.indexOf(selected.status) : -1;

    document.querySelectorAll('.step-pill').forEach((pill) => {
      const idx = statusOrder.indexOf(pill.dataset.step);
      pill.classList.remove('is-active', 'is-done');
      if (idx === activeStepIdx) pill.classList.add('is-active');
      else if (idx !== -1 && idx < activeStepIdx && selected?.status !== 'PAUSED') pill.classList.add('is-done');
    });

    if (selected) {
      livePresStatus = selected.status;
      liveDeadlineEpochMs = selected.deadline ? new Date(selected.deadline).getTime() : null;
      liveRemainingFallback = selected.remainingSeconds || 0;

      dom.ctrlBadge.textContent = CommonUI.getPhaseLabel(selected.status);
      dom.ctrlBadge.className = `badge ${CommonUI.getPhaseBadgeClass(selected.status)}`;
      dom.ctrlTitle.textContent = `#${selected.presentationOrder} ${selected.title}`;
      dom.ctrlPresenter.textContent = `${selected.presenterParticipantId} • ${selected.presenterName}`;

      const s = selected.status;
      dom.btnStart.disabled = s !== 'WAITING';
      dom.btnPause.disabled = s !== 'ACTIVE' && s !== 'UNDERSTANDING';
      dom.btnResume.disabled = s !== 'PAUSED';
      dom.btnUnderstanding.disabled = s !== 'ACTIVE' && s !== 'PAUSED';
      dom.btnEnd.disabled = s !== 'ACTIVE' && s !== 'UNDERSTANDING' && s !== 'PAUSED';
      dom.btnComplete.disabled = s !== 'INVESTMENT_CLOSED';
      dom.btnNext.disabled = Boolean(activeInQueue) || !presentations.some((p) => p.status === 'WAITING');
    } else {
      dom.ctrlBadge.textContent = 'NONE';
      dom.ctrlBadge.className = 'badge badge-neutral';
      dom.ctrlTitle.textContent = 'No presentation selected';
      dom.ctrlPresenter.textContent = '—';
      [dom.btnStart, dom.btnPause, dom.btnResume, dom.btnUnderstanding, dom.btnEnd, dom.btnComplete, dom.btnNext].forEach(
        (b) => {
          b.disabled = true;
        }
      );
    }

    updateCountdownVisual();

    // Live Monitoring Feed
    const search = dom.monSearch.value.trim().toLowerCase();
    const filteredInvs = liveInvestments.filter(
      (i) =>
        !search ||
        i.investorParticipantId.toLowerCase().includes(search) ||
        i.investorName.toLowerCase().includes(search)
    );
    const totalCoins = liveInvestments.reduce((sum, i) => sum + Number(i.amount), 0);
    dom.monTotalCoins.textContent = CommonUI.formatCoins(totalCoins);
    dom.monInvestorCount.textContent = String(liveInvestments.length);

    if (filteredInvs.length === 0) {
      dom.monTbody.innerHTML =
        '<tr><td colspan="4" class="empty-state">No investments for selected presentation.</td></tr>';
    } else {
      dom.monTbody.innerHTML = filteredInvs
        .map(
          (i) => `
          <tr>
            <td><strong>${CommonUI.escapeHtml(i.investorParticipantId)}</strong> — ${CommonUI.escapeHtml(i.investorName)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(i.amount)}</strong></td>
            <td>${CommonUI.formatTime(i.createdAt)}</td>
            <td><span class="badge ${i.status === 'SETTLED' ? 'badge-success' : 'badge-primary'}">${CommonUI.escapeHtml(i.status)}</span></td>
          </tr>
        `
        )
        .join('');
    }

    // Distribution Summary
    if (selectedDistribution) {
      dom.distBadge.textContent = selectedDistribution.isSettled ? 'Settled & Credited' : 'Calculated Preview';
      dom.distBadge.className = `badge ${selectedDistribution.isSettled ? 'badge-success' : 'badge-neutral'}`;
      dom.distTotalPool.textContent = `${CommonUI.formatCoins(selectedDistribution.totalInvested)} coins`;
      dom.distPresenterShare.textContent = `${CommonUI.formatCoins(selectedDistribution.presenterShare)} coins`;
      dom.distInvestorPool.textContent = `${CommonUI.formatCoins(selectedDistribution.investorPoolDistributed)} coins`;

      const allocs = selectedDistribution.allocations || [];
      if (allocs.length === 0) {
        dom.distTbody.innerHTML =
          '<tr><td colspan="5" class="empty-state">No investor allocations yet.</td></tr>';
      } else {
        dom.distTbody.innerHTML = allocs
          .map(
            (a) => `
            <tr>
              <td class="mono">${CommonUI.escapeHtml(a.participantCode)}</td>
              <td>${CommonUI.escapeHtml(a.fullName)}</td>
              <td class="text-right">${CommonUI.formatCoins(a.investedAmount)}</td>
              <td class="text-right">${a.sharePercentage}%</td>
              <td class="text-right"><strong style="color:var(--success);">+${CommonUI.formatCoins(a.rewardAmount)}</strong></td>
            </tr>
          `
          )
          .join('');
      }
    }

    // Queue Table
    if (presentations.length === 0) {
      dom.presTableTbody.innerHTML =
        '<tr><td colspan="8" class="empty-state">Click "+ Create Presentation" to add your pitch schedule.</td></tr>';
    } else {
      dom.presTableTbody.innerHTML = presentations
        .map(
          (p) => `
          <tr>
            <td class="mono"><strong>#${p.presentationOrder}</strong></td>
            <td><strong>${CommonUI.escapeHtml(p.title)}</strong></td>
            <td>${CommonUI.escapeHtml(p.presenterParticipantId)} • ${CommonUI.escapeHtml(p.presenterName)}</td>
            <td>${p.durationSeconds}s</td>
            <td>${p.understandingPeriodSeconds}s</td>
            <td><span class="badge ${CommonUI.getPhaseBadgeClass(p.status)}">${CommonUI.escapeHtml(CommonUI.getPhaseLabel(p.status))}</span></td>
            <td class="text-right"><strong>${CommonUI.formatCoins(p.totalInvested)}</strong> (${p.investorCount})</td>
            <td class="text-right">
              <button type="button" class="btn btn-secondary btn-sm" data-select-pres="${p.id}">Control</button>
              ${p.status === 'WAITING' ? `<button type="button" class="btn btn-ghost btn-sm" data-edit-pres="${p.id}">Edit</button>` : ''}
            </td>
          </tr>
        `
        )
        .join('');
    }
  }

  function renderParticipantsSection() {
    const q = dom.partSearch.value.trim().toLowerCase();
    const filter = dom.partFilter.value;

    const filtered = participants.filter((p) => {
      const matchesText =
        !q ||
        p.participantId.toLowerCase().includes(q) ||
        p.fullName.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q);
      const matchesStatus = filter === 'ALL' || p.accountStatus === filter;
      return matchesText && matchesStatus;
    });

    dom.partCountLabel.textContent = `Showing ${filtered.length} of ${participants.length} participants`;

    if (filtered.length === 0) {
      dom.partTbody.innerHTML = '<tr><td colspan="7" class="empty-state">No matching participants found.</td></tr>';
      return;
    }

    dom.partTbody.innerHTML = filtered
      .map((p) => {
        const badgeCls =
          p.accountStatus === 'ACTIVE'
            ? 'badge-success'
            : p.accountStatus === 'PENDING'
            ? 'badge-warning'
            : 'badge-danger';
        const toggleBtn =
          p.accountStatus === 'ACTIVE'
            ? `<button type="button" class="btn btn-danger btn-sm" data-status-user="${p.id}" data-next-status="DEACTIVATED">Deactivate</button>`
            : `<button type="button" class="btn btn-success btn-sm" data-status-user="${p.id}" data-next-status="ACTIVE">${p.accountStatus === 'PENDING' ? 'Approve & Activate' : 'Reactivate'}</button>`;

        return `
          <tr>
            <td class="mono"><strong>${CommonUI.escapeHtml(p.participantId)}</strong></td>
            <td>${CommonUI.escapeHtml(p.fullName)}</td>
            <td>${CommonUI.escapeHtml(p.email)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(p.currentBalance)}</strong></td>
            <td class="text-right">${CommonUI.formatCoins(p.totalInvested)} (${p.investmentCount})</td>
            <td><span class="badge ${badgeCls}">${CommonUI.escapeHtml(p.accountStatus)}</span></td>
            <td class="text-right">
              <div class="flex gap-2" style="justify-content:flex-end;">
                <button type="button" class="btn btn-secondary btn-sm" data-view-user="${p.id}">Profile</button>
                ${toggleBtn}
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderResultsSection() {
    if (!resultsPreview) return;
    const { allPresentationsCompleted, totalPresentations, completedPresentations, finalResultsPublished, topTen } =
      resultsPreview;

    dom.btnPublishFinal.disabled = !allPresentationsCompleted || finalResultsPublished;

    if (finalResultsPublished) {
      dom.finalReadiness.className = 'alert alert-success';
      dom.finalReadiness.textContent = 'Final Top 10 results have been published to all participants.';
      dom.finalPubBadge.textContent = 'PUBLISHED';
      dom.finalPubBadge.className = 'badge badge-success';
    } else if (allPresentationsCompleted) {
      dom.finalReadiness.className = 'alert alert-info';
      dom.finalReadiness.textContent = 'All presentations are completed! Review the Top 10 below and click "Publish Final Top 10".';
      dom.finalPubBadge.textContent = 'READY TO PUBLISH';
      dom.finalPubBadge.className = 'badge badge-primary';
    } else {
      dom.finalReadiness.className = 'alert alert-warning';
      dom.finalReadiness.textContent = `${completedPresentations} of ${totalPresentations} presentations completed. Final publication unlocks after all presentations finish.`;
      dom.finalPubBadge.textContent = 'IN PROGRESS';
      dom.finalPubBadge.className = 'badge badge-neutral';
    }

    if (!topTen || topTen.length === 0) {
      dom.finalTbody.innerHTML =
        '<tr><td colspan="6" class="empty-state">No eligible participants yet (at least 1 investment required).</td></tr>';
      return;
    }

    dom.finalTbody.innerHTML = topTen
      .map(
        (r) => `
        <tr>
          <td><strong>#${r.rank}</strong></td>
          <td class="mono">${CommonUI.escapeHtml(r.participantId)}</td>
          <td>${CommonUI.escapeHtml(r.fullName)}</td>
          <td class="text-right"><strong>${CommonUI.formatCoins(r.remainingBalance)}</strong></td>
          <td class="text-right">${CommonUI.formatCoins(r.totalInvested)}</td>
          <td>${r.investmentCount}</td>
        </tr>
      `
      )
      .join('');
  }

  function renderAuditSection() {
    if (!auditLogs || auditLogs.length === 0) {
      dom.auditTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">No audit logs recorded yet.</td></tr>';
      return;
    }
    dom.auditTbody.innerHTML = auditLogs
      .map(
        (log) => `
        <tr>
          <td>${CommonUI.formatTime(log.createdAt)}</td>
          <td>${CommonUI.escapeHtml(log.adminName)}</td>
          <td><span class="badge badge-neutral">${CommonUI.escapeHtml(log.action)}</span></td>
          <td class="mono">${CommonUI.escapeHtml(log.entityType)} #${CommonUI.escapeHtml(log.entityId)}</td>
          <td class="mono" style="font-size:0.78rem;">${CommonUI.escapeHtml(JSON.stringify(log.details))}</td>
        </tr>
      `
      )
      .join('');
  }

  function populateSettingsForm() {
    const s = overviewData?.settings;
    if (!s) return;
    dom.setTitle.value = s.eventTitle;
    dom.setDesc.value = s.eventDescription;
    dom.setDuration.value = s.defaultDurationSeconds;
    dom.setUnderstanding.value = s.defaultUnderstandingSeconds;
    dom.setAutoApprove.checked = Boolean(s.autoApproveRegistration);
    dom.setOpenActive.checked = Boolean(s.investOpenDuringActive);
    dom.setOpenUnderstanding.checked = Boolean(s.investOpenDuringUnderstanding);
  }

  async function refreshSelectedPresentationDetails() {
    if (!selectedPresId) {
      liveInvestments = [];
      selectedDistribution = null;
      return;
    }
    try {
      const [invRes, distRes] = await Promise.all([
        AppAPI.apiRequest(`/api/investments/admin?presentationId=${selectedPresId}`),
        AppAPI.apiRequest(`/api/presentations/${selectedPresId}/distribution`)
      ]);
      liveInvestments = invRes.investments || [];
      selectedDistribution = distRes;
    } catch (_err) {
      liveInvestments = [];
      selectedDistribution = null;
    }
  }

  async function refreshAllData() {
    try {
      const [ov, presRes, partRes, resPrev, logsRes] = await Promise.all([
        AppAPI.apiRequest('/api/event/admin-overview'),
        AppAPI.apiRequest('/api/presentations'),
        AppAPI.apiRequest('/api/participants'),
        AppAPI.apiRequest('/api/results/preview'),
        AppAPI.apiRequest('/api/audit-logs?limit=100')
      ]);

      overviewData = ov;
      if (ov.serverTimeEpochMs) serverClockOffsetMs = ov.serverTimeEpochMs - Date.now();
      presentations = presRes.presentations || [];
      participants = partRes.participants || [];
      resultsPreview = resPrev;
      auditLogs = logsRes.logs || [];

      renderOverview();
      // Select active/next presentation before fetching its details
      const activeInQueue = presentations.find((p) =>
        ['ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED'].includes(p.status)
      );
      if (activeInQueue) {
        selectedPresId = activeInQueue.id;
      } else if (!selectedPresId || !presentations.some((p) => p.id === selectedPresId)) {
        selectedPresId = ov.settings?.activePresentationId || presentations[0]?.id || null;
      }

      await refreshSelectedPresentationDetails();
      renderPresentationsSection();
      renderParticipantsSection();
      renderResultsSection();
      renderAuditSection();
      populateSettingsForm();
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
      onDisconnect: () => CommonUI.setConnPill(dom.connPill, dom.connText, false),
      onReconnect: () => {
        CommonUI.setConnPill(dom.connPill, dom.connText, true);
        refreshAllData();
      }
    });

    if (!socket) return;

    socket.on('timer:tick', (tick) => {
      if (tick.serverTimeEpochMs) serverClockOffsetMs = tick.serverTimeEpochMs - Date.now();
      if (tick.presentationId === selectedPresId) {
        livePresStatus = tick.status;
        liveDeadlineEpochMs = tick.deadlineEpochMs || null;
        liveRemainingFallback = tick.remainingSeconds || 0;
        updateCountdownVisual();
      }
    });

    socket.on('monitoring:connectedCount', (stats) => {
      if (overviewData) overviewData.connected = stats;
      dom.ovConnected.textContent = CommonUI.formatCoins(stats.connectedParticipants || 0);
      dom.monConnectedBadge.textContent = `${stats.connectedParticipants || 0} online`;
    });

    socket.on('investment:created', () => refreshAllData());
    socket.on('participant:registered', (payload) => {
      CommonUI.showToast(
        `New registration: ${payload.participant?.participantId} (${payload.participant?.fullName})`,
        'info'
      );
      refreshAllData();
    });
    ['participant:updated', 'participant:bulkApproved', 'event:statusChanged', 'presentation:started', 'presentation:paused', 'presentation:resumed', 'presentation:understanding', 'presentation:ended', 'presentation:completed', 'results:published'].forEach(
      (evt) => socket.on(evt, () => refreshAllData())
    );
  }

  function showDashboardView() {
    dom.loginView.classList.add('hidden');
    dom.dashView.classList.remove('hidden');
    if (currentAdmin) {
      dom.adminName.textContent = currentAdmin.fullName;
      dom.adminEmail.textContent = currentAdmin.email;
    }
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
      if (data.user && data.user.role === 'ADMIN') {
        currentAdmin = data.user;
        showDashboardView();
      } else {
        showLoginView();
      }
    } catch (_err) {
      showLoginView();
    }
  }

  async function handleAdminLogin(e) {
    e.preventDefault();
    dom.emailErr.textContent = '';
    dom.pwErr.textContent = '';
    dom.loginAlert.classList.add('hidden');

    const email = dom.emailInput.value.trim().toLowerCase();
    const password = dom.pwInput.value;

    let valid = true;
    if (!email) {
      dom.emailErr.textContent = 'Administrator email is required.';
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
      const res = await AppAPI.apiRequest('/api/auth/login/admin', {
        method: 'POST',
        body: { email, password }
      });
      currentAdmin = res.user;
      CommonUI.showToast(`Signed in as ${res.user.fullName}`, 'success');
      showDashboardView();
    } catch (err) {
      dom.loginAlert.textContent = err.message;
      dom.loginAlert.classList.remove('hidden');
    } finally {
      dom.loginBtn.disabled = false;
      dom.loginBtn.textContent = 'Access Control Console';
    }
  }

  async function handleLogout() {
    try {
      await AppAPI.apiRequest('/api/auth/logout', { method: 'POST' });
    } catch (_err) {
      // Ignore network errors on logout
    }
    currentAdmin = null;
    dom.loginForm.reset();
    showLoginView();
  }

  async function runPresentationAction(actionPath, successMsg) {
    if (!selectedPresId) return;
    try {
      await AppAPI.apiRequest(`/api/presentations/${selectedPresId}/${actionPath}`, { method: 'POST' });
      CommonUI.showToast(successMsg, 'success');
      await refreshAllData();
    } catch (err) {
      CommonUI.showToast(err.message, 'danger');
    }
  }

  function openPresModal(presToEdit = null) {
    dom.pmError.classList.add('hidden');
    const assignedPresenterIds = new Set(
      presentations.filter((p) => !presToEdit || p.id !== presToEdit.id).map((p) => p.presenterUserId)
    );
    const eligiblePresenters = participants.filter(
      (p) => p.accountStatus === 'ACTIVE' && !assignedPresenterIds.has(p.id)
    );

    dom.pmPresenter.innerHTML = eligiblePresenters
      .map(
        (p) =>
          `<option value="${p.id}" ${presToEdit && presToEdit.presenterUserId === p.id ? 'selected' : ''}>${CommonUI.escapeHtml(p.participantId)} — ${CommonUI.escapeHtml(p.fullName)}</option>`
      )
      .join('');

    if (presToEdit) {
      dom.presModalTitle.textContent = 'Edit Waiting Presentation';
      dom.pmId.value = String(presToEdit.id);
      dom.pmTitle.value = presToEdit.title;
      dom.pmDesc.value = presToEdit.description || '';
      dom.pmOrder.value = String(presToEdit.presentationOrder);
      dom.pmDuration.value = String(presToEdit.durationSeconds);
      dom.pmUnderstanding.value = String(presToEdit.understandingPeriodSeconds);
    } else {
      dom.presModalTitle.textContent = 'Create Presentation';
      dom.pmId.value = '';
      dom.pmTitle.value = '';
      dom.pmDesc.value = '';
      const nextOrder = presentations.reduce((max, p) => Math.max(max, p.presentationOrder), 0) + 1;
      dom.pmOrder.value = String(nextOrder);
      dom.pmDuration.value = String(overviewData?.settings?.defaultDurationSeconds || 180);
      dom.pmUnderstanding.value = String(overviewData?.settings?.defaultUnderstandingSeconds || 30);
    }

    CommonUI.openModal(dom.presModal);
  }

  async function openParticipantDetail(userId) {
    try {
      const data = await AppAPI.apiRequest(`/api/participants/${userId}`);
      const u = data.user;
      dom.detailBody.innerHTML = `
        <div class="detail-row"><span>Participant ID</span><strong class="mono">${CommonUI.escapeHtml(u.participantId)}</strong></div>
        <div class="detail-row"><span>Full Name</span><strong>${CommonUI.escapeHtml(u.fullName)}</strong></div>
        <div class="detail-row"><span>Email</span><strong>${CommonUI.escapeHtml(u.email)}</strong></div>
        <div class="detail-row"><span>Department</span><strong>${CommonUI.escapeHtml(u.department || '—')}</strong></div>
        <div class="detail-row"><span>Registration Source</span><strong>${CommonUI.escapeHtml(u.registrationSource || 'SELF')}</strong></div>
        <div class="detail-row"><span>Account Status</span><strong>${CommonUI.escapeHtml(u.accountStatus)}</strong></div>
        <div class="detail-row"><span>Initial Balance</span><strong>${CommonUI.formatCoins(u.initialBalance)} coins</strong></div>
        <div class="detail-row"><span>Current Balance</span><strong>${CommonUI.formatCoins(u.currentBalance)} coins</strong></div>
        <div class="detail-row"><span>Confirmed Investments</span><strong>${data.investments.length}</strong></div>
      `;
      CommonUI.openModal(dom.detailModal);
    } catch (err) {
      CommonUI.showToast(err.message, 'danger');
    }
  }

  function bindEvents() {
    CommonUI.bindPasswordToggle('a-toggle-password', 'a-password-input');
    dom.loginForm.addEventListener('submit', handleAdminLogin);
    dom.logoutBtn.addEventListener('click', handleLogout);
    dom.refreshBtn.addEventListener('click', refreshAllData);
    dom.ovGotoParts.addEventListener('click', () => switchSection('participants'));

    document.querySelectorAll('.nav-item').forEach((item) => {
      item.addEventListener('click', () => switchSection(item.dataset.section));
    });

    dom.collapseBtn.addEventListener('click', () => dom.sidebar.classList.toggle('collapsed'));
    dom.mobileMenuBtn.addEventListener('click', () => {
      dom.sidebar.classList.toggle('mobile-open');
      dom.sidebarBackdrop.classList.toggle('open');
    });
    dom.sidebarBackdrop.addEventListener('click', () => {
      dom.sidebar.classList.remove('mobile-open');
      dom.sidebarBackdrop.classList.remove('open');
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        CommonUI.closeModal(document.getElementById(btn.getAttribute('data-close-modal')));
      });
    });

    // Presentation controls
    dom.ctrlSelect.addEventListener('change', async () => {
      selectedPresId = Number(dom.ctrlSelect.value) || null;
      await refreshSelectedPresentationDetails();
      renderPresentationsSection();
    });

    dom.btnStart.addEventListener('click', () => runPresentationAction('start', 'Presentation started!'));
    dom.btnPause.addEventListener('click', () => runPresentationAction('pause', 'Presentation paused.'));
    dom.btnResume.addEventListener('click', () => runPresentationAction('resume', 'Presentation resumed.'));
    dom.btnUnderstanding.addEventListener('click', () =>
      runPresentationAction('understanding', '30-second understanding period started.')
    );
    dom.btnEnd.addEventListener('click', () => runPresentationAction('end', 'Investments closed.'));
    dom.btnComplete.addEventListener('click', () =>
      runPresentationAction('complete', '75%/25% distribution settled & presentation completed!')
    );
    dom.btnNext.addEventListener('click', async () => {
      try {
        const res = await AppAPI.apiRequest('/api/presentations/next', { method: 'POST' });
        if (res.nextPresentation) {
          selectedPresId = res.nextPresentation.id;
          CommonUI.showToast(`Ready for #${res.nextPresentation.presentationOrder}: ${res.nextPresentation.title}`, 'info');
        } else {
          CommonUI.showToast('All presentations are completed!', 'success');
        }
        await refreshAllData();
      } catch (err) {
        CommonUI.showToast(err.message, 'danger');
      }
    });

    dom.monSearch.addEventListener('input', renderPresentationsSection);

    dom.btnOpenCreatePres.addEventListener('click', () => openPresModal(null));
    dom.presTableTbody.addEventListener('click', async (e) => {
      const selBtn = e.target.closest('[data-select-pres]');
      if (selBtn) {
        selectedPresId = Number(selBtn.getAttribute('data-select-pres'));
        await refreshSelectedPresentationDetails();
        renderPresentationsSection();
        return;
      }
      const editBtn = e.target.closest('[data-edit-pres]');
      if (editBtn) {
        const p = presentations.find((item) => item.id === Number(editBtn.getAttribute('data-edit-pres')));
        if (p) openPresModal(p);
      }
    });

    dom.presModalForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      dom.pmError.classList.add('hidden');

      const body = {
        presenterId: Number(dom.pmPresenter.value),
        title: dom.pmTitle.value.trim(),
        description: dom.pmDesc.value.trim(),
        presentationOrder: Number(dom.pmOrder.value),
        durationSeconds: Number(dom.pmDuration.value),
        understandingPeriodSeconds: Number(dom.pmUnderstanding.value)
      };

      try {
        if (dom.pmId.value) {
          await AppAPI.apiRequest(`/api/presentations/${dom.pmId.value}`, { method: 'PUT', body });
          CommonUI.showToast('Presentation updated.', 'success');
        } else {
          const created = await AppAPI.apiRequest('/api/presentations', { method: 'POST', body });
          selectedPresId = created.presentation.id;
          CommonUI.showToast('Presentation created.', 'success');
        }
        CommonUI.closeModal(dom.presModal);
        await refreshAllData();
      } catch (err) {
        dom.pmError.textContent = err.message;
        dom.pmError.classList.remove('hidden');
      }
    });

    // Participant management
    dom.partSearch.addEventListener('input', renderParticipantsSection);
    dom.partFilter.addEventListener('change', renderParticipantsSection);

    dom.btnOpenCreatePart.addEventListener('click', () => {
      dom.cpError.classList.add('hidden');
      dom.createPartForm.reset();
      dom.cpActivate.checked = true;
      CommonUI.openModal(dom.createPartModal);
    });

    dom.createPartForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      dom.cpError.classList.add('hidden');
      try {
        await AppAPI.apiRequest('/api/participants', {
          method: 'POST',
          body: {
            fullName: dom.cpFullname.value.trim(),
            participantId: dom.cpPid.value.trim().toUpperCase(),
            department: dom.cpDept.value.trim(),
            email: dom.cpEmail.value.trim().toLowerCase(),
            password: dom.cpPassword.value,
            activateImmediately: dom.cpActivate.checked
          }
        });
        CommonUI.closeModal(dom.createPartModal);
        CommonUI.showToast('Participant account created.', 'success');
        await refreshAllData();
      } catch (err) {
        dom.cpError.textContent = err.message;
        dom.cpError.classList.remove('hidden');
      }
    });

    dom.btnApproveAll.addEventListener('click', async () => {
      try {
        const res = await AppAPI.apiRequest('/api/participants/approve-all', { method: 'POST' });
        CommonUI.showToast(`Activated ${res.approvedCount} pending participant(s).`, 'success');
        await refreshAllData();
      } catch (err) {
        CommonUI.showToast(err.message, 'danger');
      }
    });

    dom.partTbody.addEventListener('click', async (e) => {
      const viewBtn = e.target.closest('[data-view-user]');
      if (viewBtn) {
        await openParticipantDetail(Number(viewBtn.getAttribute('data-view-user')));
        return;
      }
      const statusBtn = e.target.closest('[data-status-user]');
      if (statusBtn) {
        const userId = Number(statusBtn.getAttribute('data-status-user'));
        const accountStatus = statusBtn.getAttribute('data-next-status');
        try {
          await AppAPI.apiRequest(`/api/participants/${userId}/status`, {
            method: 'PATCH',
            body: { accountStatus }
          });
          CommonUI.showToast(`Participant status updated to ${accountStatus}.`, 'success');
          await refreshAllData();
        } catch (err) {
          CommonUI.showToast(err.message, 'danger');
        }
      }
    });

    // Final Top 10 Publish
    dom.btnPublishFinal.addEventListener('click', async () => {
      try {
        await AppAPI.apiRequest('/api/results/publish', { method: 'POST' });
        CommonUI.showToast('Official Final Top 10 published!', 'success');
        await refreshAllData();
      } catch (err) {
        CommonUI.showToast(err.message, 'danger');
      }
    });

    // Settings
    dom.settingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await AppAPI.apiRequest('/api/event/settings', {
          method: 'PUT',
          body: {
            eventTitle: dom.setTitle.value.trim(),
            eventDescription: dom.setDesc.value.trim(),
            defaultDurationSeconds: Number(dom.setDuration.value),
            defaultUnderstandingSeconds: Number(dom.setUnderstanding.value),
            autoApproveRegistration: dom.setAutoApprove.checked,
            investOpenDuringActive: dom.setOpenActive.checked,
            investOpenDuringUnderstanding: dom.setOpenUnderstanding.checked
          }
        });
        CommonUI.showToast('Event settings saved.', 'success');
        await refreshAllData();
      } catch (err) {
        CommonUI.showToast(err.message, 'danger');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && currentAdmin) refreshAllData();
    });
    global.addEventListener('online', () => {
      if (currentAdmin) refreshAllData();
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    cacheDOM();
    bindEvents();
    checkSession();
  });
})(window);
