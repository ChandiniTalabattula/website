(function (global) {
  'use strict';

  const { AppAPI, CommonUI } = global;

  function renderSnapshot(snapshot) {
    if (!snapshot) return;
    const { settings, counts, currentPresentation } = snapshot;

    const titleEl = document.getElementById('hero-heading');
    const descEl = document.getElementById('hero-description');
    const badgeEl = document.getElementById('landing-event-badge');
    const partEl = document.getElementById('landing-participants');
    const coinsEl = document.getElementById('landing-starting-coins');
    const compEl = document.getElementById('landing-completed');
    const presEl = document.getElementById('landing-presenter');
    const phaseEl = document.getElementById('landing-phase-text');

    if (settings) {
      if (titleEl) titleEl.textContent = settings.eventTitle;
      if (descEl) descEl.textContent = settings.eventDescription;
      if (coinsEl) coinsEl.textContent = CommonUI.formatCoins(settings.startingCoins);
      if (badgeEl) {
        badgeEl.textContent = settings.eventStatus;
        badgeEl.className = `badge ${
          settings.eventStatus === 'LIVE'
            ? 'badge-success'
            : settings.eventStatus === 'COMPLETED'
            ? 'badge-primary'
            : 'badge-neutral'
        }`;
      }
    }

    if (counts) {
      if (partEl) partEl.textContent = CommonUI.formatCoins(counts.activeParticipants);
      if (compEl) compEl.textContent = `${counts.completedPresentations} / ${counts.totalPresentations}`;
    }

    if (currentPresentation) {
      if (presEl) presEl.textContent = `${currentPresentation.presenterParticipantId} • ${currentPresentation.presenterName}`;
      if (phaseEl) phaseEl.textContent = `${currentPresentation.title} (${CommonUI.getPhaseLabel(currentPresentation.status)})`;
    } else {
      if (presEl) presEl.textContent = settings?.eventStatus === 'COMPLETED' ? 'Event Completed' : 'Standby';
      if (phaseEl) phaseEl.textContent = settings?.eventStatus === 'COMPLETED' ? 'Check Final Top 10' : 'No presentations queued';
    }
  }

  async function loadSnapshot() {
    try {
      const data = await AppAPI.apiRequest('/api/event/status');
      renderSnapshot(data);
    } catch (_err) {
      const badgeEl = document.getElementById('landing-event-badge');
      if (badgeEl) badgeEl.textContent = 'Offline';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadSnapshot();
    const connPill = document.getElementById('landing-conn-status');
    const connText = connPill ? connPill.querySelector('span:last-child') : null;

    const socket = AppAPI.connectSocket({
      onConnect: () => {
        CommonUI.setConnPill(connPill, connText, true);
        loadSnapshot();
      },
      onDisconnect: () => {
        CommonUI.setConnPill(connPill, connText, false);
      }
    });

    if (socket) {
      ['event:statusChanged', 'presentation:started', 'presentation:understanding', 'presentation:ended', 'presentation:completed', 'results:published'].forEach(
        (evt) => socket.on(evt, renderSnapshot)
      );
    }
  });
})(window);
