/* ==========================================================================
   ADMINISTRATOR CONSOLE LOGIC
   Controls presentation lifecycle, 30s closing timer, live monitoring,
   75%/25% distribution summary, participant management & final Top 10 publish.
   ========================================================================== */

(function (global) {
  'use strict';

  const { MockData, Calculations, CommonUI } = global;
  const STATUS = MockData.PRESENTATION_STATUS;

  const SECTION_TITLES = {
    overview: 'Dashboard Overview',
    presentations: 'Presentation Control & Monitoring',
    participants: 'Participant Management',
    leaderboard: 'Administrator Leaderboard',
    final: 'Final Results Management'
  };

  let activeSection = 'overview';
  let timerInterval = null;
  const dom = {};

  function cacheDOM() {
    dom.loginView = document.getElementById('admin-login-view');
    dom.dashView = document.getElementById('admin-dashboard-view');

    // Login
    dom.loginForm = document.getElementById('a-login-form');
    dom.emailInput = document.getElementById('a-email-input');
    dom.pwInput = document.getElementById('a-password-input');
    dom.emailErr = document.getElementById('a-email-error');
    dom.pwErr = document.getElementById('a-password-error');
    dom.loginAlert = document.getElementById('a-login-alert');

    // Shell
    dom.sidebar = document.getElementById('admin-sidebar');
    dom.collapseBtn = document.getElementById('sidebar-collapse-btn');
    dom.mobileMenuBtn = document.getElementById('mobile-menu-btn');
    dom.adminName = document.getElementById('sidebar-admin-name');
    dom.adminId = document.getElementById('sidebar-admin-id');
    dom.topbarTitle = document.getElementById('topbar-page-title');
    dom.topbarBadge = document.getElementById('topbar-stage-badge');
    dom.resetDemoBtn = document.getElementById('admin-reset-demo-btn');
    dom.logoutBtn = document.getElementById('admin-logout-btn');

    // Overview
    dom.ovTotal = document.getElementById('ov-total-participants');
    dom.ovCompleted = document.getElementById('ov-completed');
    dom.ovRemaining = document.getElementById('ov-remaining');
    dom.ovPresenter = document.getElementById('ov-current-presenter');
    dom.ovDistributed = document.getElementById('ov-coins-distributed');
    dom.ovInvestments = document.getElementById('ov-total-investments');
    dom.ovEligible = document.getElementById('ov-eligible-count');
    dom.ovProgressPct = document.getElementById('ov-progress-pct');
    dom.ovProgressBar = document.getElementById('ov-progress-bar');

    // Presentation Controls
    dom.ctrlBadge = document.getElementById('ctrl-status-badge');
    dom.ctrlSelect = document.getElementById('ctrl-presenter-select');
    dom.ctrlName = document.getElementById('ctrl-presenter-name');
    dom.ctrlId = document.getElementById('ctrl-presenter-id');
    dom.ctrlTimer = document.getElementById('ctrl-timer-display');
    dom.btnStart = document.getElementById('btn-start-pres');
    dom.btnEnd = document.getElementById('btn-end-pres');
    dom.btnClose = document.getElementById('btn-close-inv');
    dom.btnPublish = document.getElementById('btn-publish-res');
    dom.btnNext = document.getElementById('btn-next-part');

    // Live Monitoring
    dom.liveMonStatus = document.getElementById('live-mon-status');
    dom.monTotal = document.getElementById('mon-total-received');
    dom.monCount = document.getElementById('mon-investor-count');
    dom.monTime = document.getElementById('mon-remaining-time');
    dom.monTbody = document.getElementById('mon-transactions-tbody');

    // Distribution Summary
    dom.distBadge = document.getElementById('dist-card-badge');
    dom.distTotal = document.getElementById('dist-total-pool');
    dom.distPresenter = document.getElementById('dist-presenter-share');
    dom.distPool = document.getElementById('dist-investor-pool');
    dom.distTbody = document.getElementById('dist-allocations-tbody');

    // Participants Table
    dom.partSearch = document.getElementById('part-search-input');
    dom.partFilter = document.getElementById('part-status-filter');
    dom.partCountLabel = document.getElementById('part-count-label');
    dom.partTbody = document.getElementById('admin-participants-tbody');

    // Leaderboard
    dom.lbBadge = document.getElementById('admin-lb-badge');
    dom.lbTbody = document.getElementById('admin-leaderboard-tbody');

    // Final Results
    dom.btnPublishFinal = document.getElementById('btn-publish-final');
    dom.finalReadiness = document.getElementById('final-readiness-msg');
    dom.finalPubBadge = document.getElementById('final-pub-status-badge');
    dom.finalTbody = document.getElementById('admin-final-tbody');

    // Demo Helpers
    dom.simBidsBtn = document.getElementById('demo-simulate-bids-btn');
    dom.fastForwardBtn = document.getElementById('demo-fast-forward-btn');

    // Detail Modal
    dom.detailModal = document.getElementById('part-detail-modal');
    dom.detailBody = document.getElementById('detail-modal-body');
    dom.detailCloseX = document.getElementById('detail-close-x');
    dom.detailCloseBtn = document.getElementById('detail-close-btn');
  }

  function getCurrentAdmin() {
    const session = MockData.getSession();
    if (!session || session.role !== 'admin') return null;
    return MockData.MOCK_ADMINS.find((a) => a.id === session.userId) || null;
  }

  function handleAdminLogin(e) {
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

    const admin = MockData.MOCK_ADMINS.find(
      (a) => a.email.toLowerCase() === email && a.password === password
    );

    if (!admin) {
      dom.loginAlert.textContent = 'Invalid administrator credentials.';
      dom.loginAlert.classList.remove('hidden');
      return;
    }

    MockData.setSession({ role: 'admin', userId: admin.id });
    CommonUI.showToast(`Signed in as ${admin.name}`, 'success');
    renderApp();
  }

  function handleLogout() {
    MockData.clearSession();
    dom.loginForm.reset();
    renderApp();
  }

  function finalizeWindowIfExpired(state) {
    const pres = state.presentation;
    if (pres.status === STATUS.ADDITIONAL_30S && pres.additionalWindowEndsAt) {
      if (Date.now() >= pres.additionalWindowEndsAt) {
        closeInvestmentInternal(state);
        MockData.saveState(state);
        CommonUI.showToast('30-second additional window ended. Investments closed automatically.', 'info');
        return true;
      }
    }
    return false;
  }

  function closeInvestmentInternal(state) {
    const pres = state.presentation;
    const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);
    const currentInvestments = state.investments.filter((i) => i.presenterId === pres.currentPresenterId);

    pres.status = STATUS.CLOSED;
    pres.closedAt = new Date().toISOString();
    pres.lastDistribution = Calculations.calculateDistribution(
      pres.currentPresenterId,
      presenter ? presenter.name : pres.currentPresenterId,
      currentInvestments
    );
  }

  function updateTimersOnly(state) {
    const pres = state.presentation;
    let display = '--:--';

    if (pres.status === STATUS.ADDITIONAL_30S && pres.additionalWindowEndsAt) {
      const rem = (pres.additionalWindowEndsAt - Date.now()) / 1000;
      display = CommonUI.formatCountdown(rem);
    } else if (pres.status === STATUS.RUNNING && pres.startedAt) {
      const elapsed = Math.floor((Date.now() - pres.startedAt) / 1000);
      display = CommonUI.formatCountdown(elapsed);
    }

    dom.ctrlTimer.textContent = display;
    dom.monTime.textContent = display;
  }

  function renderApp() {
    const admin = getCurrentAdmin();
    if (!admin) {
      dom.loginView.classList.remove('hidden');
      dom.dashView.classList.add('hidden');
      if (timerInterval) clearInterval(timerInterval);
      timerInterval = null;
      return;
    }

    dom.loginView.classList.add('hidden');
    dom.dashView.classList.remove('hidden');

    dom.adminName.textContent = admin.name;
    dom.adminId.textContent = admin.id;

    const state = MockData.loadState();
    finalizeWindowIfExpired(state);

    renderOverview(state);
    renderPresentationControl(state);
    renderParticipantsTable(state);
    renderLeaderboard(state);
    renderFinalSection(state);

    if (!timerInterval) {
      timerInterval = setInterval(() => {
        const latest = MockData.loadState();
        const changed = finalizeWindowIfExpired(latest);
        if (changed) {
          renderApp();
        } else {
          updateTimersOnly(latest);
        }
      }, 500);
    }
  }

  function renderOverview(state) {
    const total = state.participants.length;
    const completed = state.participants.filter((p) => p.status === 'Completed').length;
    const remaining = total - completed;
    const presenter = state.participants.find((p) => p.id === state.presentation.currentPresenterId);
    const totalInvestedAll = state.investments.reduce((s, i) => s + i.amount, 0);
    const eligibleCount = state.participants.filter((p) => Calculations.isParticipantEligible(p)).length;
    const pct = Math.round((completed / total) * 100);

    dom.ovTotal.textContent = String(total);
    dom.ovCompleted.textContent = String(completed);
    dom.ovRemaining.textContent = String(remaining);
    dom.ovPresenter.textContent = presenter ? `${presenter.id} • ${presenter.name}` : 'All Done';
    dom.ovDistributed.textContent = CommonUI.formatCoins(totalInvestedAll);
    dom.ovInvestments.textContent = String(state.investments.length);
    dom.ovEligible.textContent = String(eligibleCount);
    dom.ovProgressPct.textContent = `${pct}% (${completed}/${total})`;
    dom.ovProgressBar.style.width = `${pct}%`;

    dom.topbarBadge.textContent = state.presentation.status;
    dom.topbarBadge.className = `badge ${CommonUI.getStatusBadgeClass(state.presentation.status)}`;
  }

  function renderPresentationControl(state) {
    const pres = state.presentation;
    const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);

    // Stepper highlights
    const order = [STATUS.WAITING, STATUS.RUNNING, STATUS.ADDITIONAL_30S, STATUS.CLOSED, STATUS.PUBLISHED];
    const activeIdx = order.indexOf(pres.status);
    document.querySelectorAll('.step-pill').forEach((pill) => {
      const idx = order.indexOf(pill.dataset.step);
      pill.classList.remove('is-active', 'is-done');
      if (idx === activeIdx) pill.classList.add('is-active');
      else if (idx < activeIdx) pill.classList.add('is-done');
    });

    dom.ctrlBadge.textContent = pres.status;
    dom.ctrlBadge.className = `badge ${CommonUI.getStatusBadgeClass(pres.status)}`;

    // Presenter dropdown (locked once presentation starts until published)
    const waitingParticipants = state.participants.filter((p) => p.status !== 'Completed');
    if (waitingParticipants.length === 0) {
      dom.ctrlSelect.innerHTML = '<option value="">All presentations completed</option>';
      dom.ctrlSelect.disabled = true;
    } else {
      dom.ctrlSelect.innerHTML = waitingParticipants
        .map(
          (p) =>
            `<option value="${p.id}" ${p.id === pres.currentPresenterId ? 'selected' : ''}>${p.id} — ${CommonUI.escapeHtml(p.name)}</option>`
        )
        .join('');
      // Prevent switching presenter mid-round before finalized
      dom.ctrlSelect.disabled = pres.status !== STATUS.WAITING;
    }

    if (presenter) {
      dom.ctrlName.textContent = presenter.name;
      dom.ctrlId.textContent = presenter.id;
    } else {
      dom.ctrlName.textContent = 'All Presentations Completed';
      dom.ctrlId.textContent = '—';
    }

    // Strict button state machine
    const hasPresenter = Boolean(presenter);
    dom.btnStart.disabled = !hasPresenter || pres.status !== STATUS.WAITING;
    dom.btnEnd.disabled = !hasPresenter || pres.status !== STATUS.RUNNING;
    dom.btnClose.disabled = !hasPresenter || (pres.status !== STATUS.RUNNING && pres.status !== STATUS.ADDITIONAL_30S);
    dom.btnPublish.disabled = !hasPresenter || pres.status !== STATUS.CLOSED;
    dom.btnNext.disabled = pres.status !== STATUS.PUBLISHED || waitingParticipants.length === 0;

    updateTimersOnly(state);

    // Live Monitoring Panel
    const currentInvs = presenter
      ? state.investments.filter((i) => i.presenterId === presenter.id)
      : [];
    const totalPool = currentInvs.reduce((s, i) => s + i.amount, 0);

    const isWindowOpen = pres.status === STATUS.RUNNING || pres.status === STATUS.ADDITIONAL_30S;
    dom.liveMonStatus.textContent = isWindowOpen ? 'Window Open' : 'Closed';
    dom.liveMonStatus.className = `badge ${isWindowOpen ? 'badge-success' : 'badge-neutral'}`;

    dom.monTotal.textContent = CommonUI.formatCoins(totalPool);
    dom.monCount.textContent = String(currentInvs.length);

    if (currentInvs.length === 0) {
      dom.monTbody.innerHTML =
        '<tr><td colspan="4" class="empty-state">No investments recorded for current presenter yet.</td></tr>';
    } else {
      dom.monTbody.innerHTML = currentInvs
        .slice()
        .reverse()
        .map(
          (inv) => `
          <tr>
            <td><strong>${CommonUI.escapeHtml(inv.investorId)}</strong> — ${CommonUI.escapeHtml(inv.investorName)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(inv.amount)}</strong></td>
            <td>${CommonUI.formatTime(inv.timestamp)}</td>
            <td><span class="badge badge-primary">${CommonUI.escapeHtml(inv.status)}</span></td>
          </tr>
        `
        )
        .join('');
    }

    // Distribution Summary Card (Live preview or locked closed/published calculation)
    const dist =
      pres.status === STATUS.CLOSED || pres.status === STATUS.PUBLISHED
        ? pres.lastDistribution
        : presenter
        ? Calculations.calculateDistribution(presenter.id, presenter.name, currentInvs)
        : null;

    if (!dist) {
      dom.distBadge.textContent = 'No Active Presenter';
      dom.distTotal.textContent = '0 coins';
      dom.distPresenter.textContent = '0 coins';
      dom.distPool.textContent = '0 coins';
      dom.distTbody.innerHTML = '<tr><td colspan="5" class="empty-state">No distribution data.</td></tr>';
      return;
    }

    dom.distBadge.textContent =
      pres.status === STATUS.PUBLISHED
        ? 'Published & Credited'
        : pres.status === STATUS.CLOSED
        ? 'Ready to Publish'
        : 'Live Preview';
    dom.distBadge.className = `badge ${
      pres.status === STATUS.PUBLISHED ? 'badge-success' : pres.status === STATUS.CLOSED ? 'badge-warning' : 'badge-neutral'
    }`;

    dom.distTotal.textContent = `${CommonUI.formatCoins(dist.totalPool)} coins`;
    dom.distPresenter.textContent = `${CommonUI.formatCoins(dist.presenterShare)} coins`;
    dom.distPool.textContent = `${CommonUI.formatCoins(dist.investorPool)} coins`;

    if (dist.allocations.length === 0) {
      dom.distTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">No investor allocations yet for this presentation.</td></tr>';
    } else {
      dom.distTbody.innerHTML = dist.allocations
        .map(
          (a) => `
          <tr>
            <td class="mono">${CommonUI.escapeHtml(a.investorId)}</td>
            <td>${CommonUI.escapeHtml(a.investorName)}</td>
            <td class="text-right">${CommonUI.formatCoins(a.investedAmount)}</td>
            <td class="text-right">${a.sharePercentage}%</td>
            <td class="text-right"><strong style="color: var(--success);">+${CommonUI.formatCoins(a.rewardAmount)}</strong></td>
          </tr>
        `
        )
        .join('');
    }
  }

  function renderParticipantsTable(state) {
    const query = dom.partSearch.value.trim().toLowerCase();
    const filter = dom.partFilter.value;

    const filtered = state.participants.filter((p) => {
      const matchesText = p.id.toLowerCase().includes(query) || p.name.toLowerCase().includes(query);
      const matchesStatus = filter === 'ALL' || p.status === filter;
      return matchesText && matchesStatus;
    });

    dom.partCountLabel.textContent = `Showing ${filtered.length} of ${state.participants.length} participants`;

    if (filtered.length === 0) {
      dom.partTbody.innerHTML = '<tr><td colspan="7" class="empty-state">No matching participants found.</td></tr>';
      return;
    }

    dom.partTbody.innerHTML = filtered
      .map((p) => {
        const eligible = Calculations.isParticipantEligible(p);
        const statusBadge =
          p.status === 'Completed'
            ? 'badge-success'
            : p.status === 'Presenting'
            ? 'badge-primary'
            : 'badge-neutral';

        return `
          <tr>
            <td class="mono"><strong>${CommonUI.escapeHtml(p.id)}</strong></td>
            <td>${CommonUI.escapeHtml(p.name)}</td>
            <td class="text-right">${CommonUI.formatCoins(p.initialCoins)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(p.currentBalance)}</strong></td>
            <td><span class="badge ${statusBadge}">${CommonUI.escapeHtml(p.status)}</span></td>
            <td>
              <span class="badge ${eligible ? 'badge-success' : 'badge-warning'}">
                ${eligible ? 'Eligible' : 'Not Eligible Yet'}
              </span>
            </td>
            <td class="text-right">
              <button type="button" class="btn btn-secondary btn-sm" data-view-participant="${CommonUI.escapeHtml(p.id)}">
                View Details
              </button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderLeaderboard(state) {
    const rows = Calculations.getProvisionalLeaderboard(state.participants);
    dom.lbBadge.textContent = state.finalResultsPublished ? 'FINAL EVENT STANDINGS' : 'PROVISIONAL RANKINGS';
    dom.lbBadge.className = `badge ${state.finalResultsPublished ? 'badge-success' : 'badge-warning'}`;

    dom.lbTbody.innerHTML = rows
      .map((r) => {
        return `
          <tr>
            <td><strong>#${r.rank}</strong></td>
            <td class="mono">${CommonUI.escapeHtml(r.id)}</td>
            <td>${CommonUI.escapeHtml(r.name)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(r.currentBalance)}</strong></td>
            <td class="text-right">${CommonUI.formatCoins(r.totalPresenterEarnings)}</td>
            <td class="text-right">${CommonUI.formatCoins(r.totalInvested)}</td>
            <td>${r.investmentCount} investment(s)</td>
            <td>
              <span class="badge ${r.eligible ? 'badge-success' : 'badge-neutral'}">
                ${r.eligible ? 'Eligible' : 'Ineligible'}
              </span>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderFinalSection(state) {
    const allCompleted = state.participants.every((p) => p.status === 'Completed');
    dom.btnPublishFinal.disabled = !allCompleted || state.finalResultsPublished;

    if (state.finalResultsPublished) {
      dom.finalReadiness.className = 'alert alert-success';
      dom.finalReadiness.textContent = `Final Top 10 results have been published (at ${CommonUI.formatTime(state.finalResultsPublishedAt)}).`;
      dom.finalPubBadge.textContent = 'Published';
      dom.finalPubBadge.className = 'badge badge-success';
    } else if (allCompleted) {
      dom.finalReadiness.className = 'alert alert-info';
      dom.finalReadiness.textContent = 'All presentations are completed. Review the eligible Top 10 below and click Publish Final Results.';
      dom.finalPubBadge.textContent = 'Ready to Publish';
      dom.finalPubBadge.className = 'badge badge-primary';
    } else {
      const rem = state.participants.filter((p) => p.status !== 'Completed').length;
      dom.finalReadiness.className = 'alert alert-warning';
      dom.finalReadiness.textContent = `${rem} presentation(s) remaining. Final Top 10 cannot be published until every presentation is completed.`;
      dom.finalPubBadge.textContent = 'In Progress';
      dom.finalPubBadge.className = 'badge badge-neutral';
    }

    const topTen = Calculations.getFinalTopTen(state.participants);
    if (topTen.length === 0) {
      dom.finalTbody.innerHTML =
        '<tr><td colspan="7" class="empty-state">No eligible participants yet (at least 1 investment required).</td></tr>';
      return;
    }

    dom.finalTbody.innerHTML = topTen
      .map((row) => {
        const medal =
          row.rank === 1
            ? '<span class="badge badge-primary">Winner</span>'
            : row.rank === 2
            ? '<span class="badge badge-success">Runner-Up</span>'
            : row.rank === 3
            ? '<span class="badge badge-warning">Third Place</span>'
            : '<span class="badge badge-neutral">Top 10</span>';

        return `
          <tr>
            <td><strong>#${row.rank}</strong></td>
            <td class="mono">${CommonUI.escapeHtml(row.id)}</td>
            <td>${CommonUI.escapeHtml(row.name)}</td>
            <td class="text-right"><strong>${CommonUI.formatCoins(row.currentBalance)}</strong></td>
            <td>${row.investmentCount}</td>
            <td><span class="badge badge-warning">${CommonUI.escapeHtml(row.finalScoreLabel)}</span></td>
            <td>${medal}</td>
          </tr>
        `;
      })
      .join('');
  }

  /* ================= PRESENTATION ACTION HANDLERS ================= */

  function handleStartPresentation() {
    const state = MockData.loadState();
    const pres = state.presentation;
    if (pres.status !== STATUS.WAITING) return;

    const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);
    if (!presenter) return;

    presenter.status = 'Presenting';
    pres.status = STATUS.RUNNING;
    pres.startedAt = Date.now();
    pres.additionalWindowEndsAt = null;
    pres.closedAt = null;
    pres.lastDistribution = null;

    MockData.saveState(state);
    CommonUI.showToast(`Presentation started for ${presenter.id} (${presenter.name}).`, 'success');
    renderApp();
  }

  function handleEndPresentation() {
    const state = MockData.loadState();
    const pres = state.presentation;
    if (pres.status !== STATUS.RUNNING) return;

    pres.status = STATUS.ADDITIONAL_30S;
    pres.additionalWindowEndsAt = Date.now() + MockData.ADDITIONAL_WINDOW_SECONDS * 1000;

    MockData.saveState(state);
    CommonUI.showToast('Presentation ended. 30-second additional investment window started.', 'warning');
    renderApp();
  }

  function handleCloseInvestment() {
    const state = MockData.loadState();
    const pres = state.presentation;
    if (pres.status !== STATUS.RUNNING && pres.status !== STATUS.ADDITIONAL_30S) return;

    closeInvestmentInternal(state);
    MockData.saveState(state);
    CommonUI.showToast('Investment window closed. Distribution calculated.', 'info');
    renderApp();
  }

  function handlePublishResults() {
    const state = MockData.loadState();
    const pres = state.presentation;
    if (pres.status !== STATUS.CLOSED || !pres.lastDistribution) return;

    Calculations.applyDistributionCredits(state, pres.lastDistribution);
    state.distributions.push(pres.lastDistribution);
    pres.status = STATUS.PUBLISHED;

    MockData.saveState(state);
    CommonUI.showToast(`Results published for ${pres.currentPresenterId}. Balances updated.`, 'success');
    renderApp();
  }

  function handleNextParticipant() {
    const state = MockData.loadState();
    const pres = state.presentation;
    if (pres.status !== STATUS.PUBLISHED) {
      CommonUI.showToast('Finalize and publish current presentation results first.', 'warning');
      return;
    }

    const next = state.participants.find((p) => p.status === 'Waiting');
    pres.currentPresenterId = next ? next.id : null;
    pres.status = STATUS.WAITING;
    pres.startedAt = null;
    pres.additionalWindowEndsAt = null;
    pres.closedAt = null;
    pres.lastDistribution = null;

    MockData.saveState(state);
    CommonUI.showToast(
      next ? `Moved to next presenter: ${next.id} (${next.name}).` : 'All presentations completed!',
      'info'
    );
    renderApp();
  }

  function handlePresenterSelectChange() {
    const state = MockData.loadState();
    if (state.presentation.status !== STATUS.WAITING) {
      CommonUI.showToast('Cannot change presenter while a presentation is active or unfinalized.', 'warning');
      renderApp();
      return;
    }
    state.presentation.currentPresenterId = dom.ctrlSelect.value;
    MockData.saveState(state);
    renderApp();
  }

  function handlePublishFinalResults() {
    const state = MockData.loadState();
    const allCompleted = state.participants.every((p) => p.status === 'Completed');
    if (!allCompleted) {
      CommonUI.showToast('Complete all presentations before publishing final results.', 'warning');
      return;
    }

    state.finalResultsPublished = true;
    state.finalResultsPublishedAt = new Date().toISOString();
    MockData.saveState(state);
    CommonUI.showToast('Final Top 10 results published!', 'success');
    renderApp();
  }

  /* ================= DEMO SIMULATION HELPERS ================= */

  function handleSimulateBids() {
    const state = MockData.loadState();
    const pres = state.presentation;
    if (pres.status !== STATUS.RUNNING && pres.status !== STATUS.ADDITIONAL_30S) {
      CommonUI.showToast('Start a presentation first so the investment window is open.', 'warning');
      return;
    }

    const candidates = state.participants.filter(
      (p) =>
        p.id !== pres.currentPresenterId &&
        p.currentBalance >= 200 &&
        !state.investments.some((i) => i.presenterId === pres.currentPresenterId && i.investorId === p.id)
    );

    const sample = candidates.slice(0, 3);
    if (sample.length === 0) {
      CommonUI.showToast('No eligible mock investors available for this round.', 'info');
      return;
    }

    const presenter = state.participants.find((p) => p.id === pres.currentPresenterId);
    const amounts = [500, 300, 200];

    sample.forEach((invUser, idx) => {
      const amt = Math.min(amounts[idx] || 100, invUser.currentBalance);
      if (amt >= MockData.MIN_INVESTMENT) {
        state.investments.push({
          id: `SIM-${Date.now()}-${idx}`,
          presenterId: presenter.id,
          presenterName: presenter.name,
          investorId: invUser.id,
          investorName: invUser.name,
          amount: amt,
          timestamp: new Date().toISOString(),
          status: 'Confirmed',
          rewardEarned: 0
        });
        Calculations.applyInvestmentDebit(invUser, amt);
      }
    });

    MockData.saveState(state);
    CommonUI.showToast(`Simulated ${sample.length} peer investments for ${presenter.id}.`, 'success');
    renderApp();
  }

  function handleFastForwardDemo() {
    const state = MockData.loadState();
    const remaining = state.participants.filter((p) => p.status !== 'Completed');

    remaining.forEach((presenter) => {
      const investors = state.participants.filter(
        (p) => p.id !== presenter.id && p.currentBalance >= 100
      ).slice(0, 3);

      investors.forEach((invUser) => {
        const already = state.investments.some(
          (i) => i.presenterId === presenter.id && i.investorId === invUser.id
        );
        if (!already && invUser.currentBalance >= 100) {
          const amt = Math.min(200, invUser.currentBalance);
          state.investments.push({
            id: `FF-${presenter.id}-${invUser.id}`,
            presenterId: presenter.id,
            presenterName: presenter.name,
            investorId: invUser.id,
            investorName: invUser.name,
            amount: amt,
            timestamp: new Date().toISOString(),
            status: 'Confirmed',
            rewardEarned: 0
          });
          Calculations.applyInvestmentDebit(invUser, amt);
        }
      });

      const presInvs = state.investments.filter((i) => i.presenterId === presenter.id);
      const dist = Calculations.calculateDistribution(presenter.id, presenter.name, presInvs);
      Calculations.applyDistributionCredits(state, dist);
      state.distributions.push(dist);
    });

    state.presentation.currentPresenterId = null;
    state.presentation.status = STATUS.PUBLISHED;
    state.presentation.startedAt = null;
    state.presentation.additionalWindowEndsAt = null;
    state.presentation.closedAt = null;
    state.presentation.lastDistribution = null;
    MockData.saveState(state);
    CommonUI.showToast('Demo fast-forwarded all presentations. You can now publish Final Top 10!', 'success');
    renderApp();
  }

  function openParticipantDetail(participantId) {
    const state = MockData.loadState();
    const p = state.participants.find((item) => item.id === participantId);
    if (!p) return;

    const eligible = Calculations.isParticipantEligible(p);
    dom.detailBody.innerHTML = `
      <div class="profile-menu-row"><span>Participant ID</span><strong class="mono">${CommonUI.escapeHtml(p.id)}</strong></div>
      <div class="profile-menu-row"><span>Name</span><strong>${CommonUI.escapeHtml(p.name)}</strong></div>
      <div class="profile-menu-row"><span>Registration Status</span><strong>${CommonUI.escapeHtml(p.registrationStatus)}</strong></div>
      <div class="profile-menu-row"><span>Presentation Status</span><strong>${CommonUI.escapeHtml(p.status)}</strong></div>
      <div class="profile-menu-row"><span>Initial Coins</span><strong>${CommonUI.formatCoins(p.initialCoins)}</strong></div>
      <div class="profile-menu-row"><span>Current Balance</span><strong>${CommonUI.formatCoins(p.currentBalance)}</strong></div>
      <div class="profile-menu-row"><span>Total Invested</span><strong>${CommonUI.formatCoins(p.totalInvested)} (${p.investmentCount} tx)</strong></div>
      <div class="profile-menu-row"><span>Rewards Received (25%)</span><strong>${CommonUI.formatCoins(p.totalRewardsReceived)}</strong></div>
      <div class="profile-menu-row"><span>Presenter Share (75%)</span><strong>${CommonUI.formatCoins(p.totalPresenterEarnings)}</strong></div>
      <div class="profile-menu-row"><span>Top 10 Eligibility</span><strong>${eligible ? 'Eligible' : 'Ineligible (0 investments)'}</strong></div>
    `;
    CommonUI.openModal(dom.detailModal);
  }

  function bindEvents() {
    CommonUI.bindPasswordToggle('a-toggle-password', 'a-password-input');
    dom.loginForm.addEventListener('submit', handleAdminLogin);
    dom.logoutBtn.addEventListener('click', handleLogout);

    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach((item) => {
      item.addEventListener('click', () => {
        activeSection = item.dataset.section;
        document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
        item.classList.add('active');

        Object.keys(SECTION_TITLES).forEach((sec) => {
          document.getElementById(`section-${sec}`).classList.toggle('hidden', sec !== activeSection);
        });
        dom.topbarTitle.textContent = SECTION_TITLES[activeSection];
        dom.sidebar.classList.remove('mobile-open');
      });
    });

    dom.collapseBtn.addEventListener('click', () => {
      dom.sidebar.classList.toggle('collapsed');
    });

    dom.mobileMenuBtn.addEventListener('click', () => {
      dom.sidebar.classList.toggle('mobile-open');
    });

    // Presentation controls
    dom.ctrlSelect.addEventListener('change', handlePresenterSelectChange);
    dom.btnStart.addEventListener('click', handleStartPresentation);
    dom.btnEnd.addEventListener('click', handleEndPresentation);
    dom.btnClose.addEventListener('click', handleCloseInvestment);
    dom.btnPublish.addEventListener('click', handlePublishResults);
    dom.btnNext.addEventListener('click', handleNextParticipant);
    dom.btnPublishFinal.addEventListener('click', handlePublishFinalResults);

    // Participant search & filter
    dom.partSearch.addEventListener('input', () => renderParticipantsTable(MockData.loadState()));
    dom.partFilter.addEventListener('change', () => renderParticipantsTable(MockData.loadState()));

    // Event delegation for "View Details" buttons
    dom.partTbody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-view-participant]');
      if (btn) {
        openParticipantDetail(btn.getAttribute('data-view-participant'));
      }
    });

    dom.detailCloseX.addEventListener('click', () => CommonUI.closeModal(dom.detailModal));
    dom.detailCloseBtn.addEventListener('click', () => CommonUI.closeModal(dom.detailModal));

    // Demo helpers
    dom.simBidsBtn.addEventListener('click', handleSimulateBids);
    dom.fastForwardBtn.addEventListener('click', handleFastForwardDemo);
    dom.resetDemoBtn.addEventListener('click', () => {
      MockData.resetState();
      CommonUI.showToast('Demo state reset to initial 20 participants (1,000 coins each).', 'info');
      renderApp();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !dom.detailModal.classList.contains('hidden')) {
        CommonUI.closeModal(dom.detailModal);
      }
    });

    // Cross-tab sync when Participant invests in another tab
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
