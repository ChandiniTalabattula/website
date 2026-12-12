'use strict';

const { getPool, withTransaction } = require('../database/pool');
const AppError = require('../utils/AppError');
const { recordAuditLog } = require('./auditService');

function isInvestmentAllowedForPhase(presentation, settings, nowMs = Date.now()) {
  if (!presentation || !settings) return false;
  if (presentation.status === 'ACTIVE') {
    if (!settings.investOpenDuringActive) return false;
    return presentation.deadline ? new Date(presentation.deadline).getTime() > nowMs : false;
  }
  if (presentation.status === 'UNDERSTANDING') {
    if (!settings.investOpenDuringUnderstanding) return false;
    return presentation.deadline ? new Date(presentation.deadline).getTime() > nowMs : false;
  }
  return false;
}

function computeRemainingSeconds(presentation, nowMs = Date.now()) {
  if (!presentation) return 0;
  if (presentation.status === 'PAUSED') {
    return Math.max(0, Number(presentation.remainingSecondsWhenPaused || 0));
  }
  if (presentation.status === 'ACTIVE' || presentation.status === 'UNDERSTANDING') {
    if (!presentation.deadline) return 0;
    const diffMs = new Date(presentation.deadline).getTime() - nowMs;
    return Math.max(0, Math.ceil(diffMs / 1000));
  }
  return 0;
}

async function getEventSettings(clientOrPool = getPool()) {
  const { rows } = await clientOrPool.query(`
    SELECT
      id,
      event_title AS "eventTitle",
      event_description AS "eventDescription",
      event_status AS "eventStatus",
      starting_coins AS "startingCoins",
      min_investment AS "minInvestment",
      default_duration_seconds AS "defaultDurationSeconds",
      default_understanding_seconds AS "defaultUnderstandingSeconds",
      invest_open_during_active AS "investOpenDuringActive",
      invest_open_during_understanding AS "investOpenDuringUnderstanding",
      auto_approve_registration AS "autoApproveRegistration",
      active_presentation_id AS "activePresentationId",
      final_results_published AS "finalResultsPublished",
      final_results_published_at AS "finalResultsPublishedAt",
      updated_at AS "updatedAt"
    FROM event_settings
    WHERE id = 1
  `);
  return rows[0];
}

async function getPublicEventSnapshot() {
  const pool = getPool();
  const [settings, { rows: countsRows }, { rows: activeRows }] = await Promise.all([
    getEventSettings(pool),
    pool.query(`
      SELECT
        (SELECT COUNT(*)::INTEGER FROM users WHERE role = 'PARTICIPANT') AS "totalParticipants",
        (SELECT COUNT(*)::INTEGER FROM users WHERE role = 'PARTICIPANT' AND account_status = 'ACTIVE') AS "activeParticipants",
        (SELECT COUNT(*)::INTEGER FROM users WHERE role = 'PARTICIPANT' AND account_status = 'PENDING') AS "pendingParticipants",
        (SELECT COUNT(*)::INTEGER FROM presentations) AS "totalPresentations",
        (SELECT COUNT(*)::INTEGER FROM presentations WHERE status = 'COMPLETED') AS "completedPresentations"
    `),
    pool.query(`
      SELECT
        p.id,
        p.presenter_id AS "presenterUserId",
        u.participant_id AS "presenterParticipantId",
        u.full_name AS "presenterName",
        p.title,
        p.description,
        p.presentation_order AS "presentationOrder",
        p.duration_seconds AS "durationSeconds",
        p.understanding_period_seconds AS "understandingPeriodSeconds",
        p.status,
        p.paused_from_status AS "pausedFromStatus",
        p.remaining_seconds_when_paused AS "remainingSecondsWhenPaused",
        ps.started_at AS "startedAt",
        ps.understanding_started_at AS "understandingStartedAt",
        ps.paused_at AS "pausedAt",
        ps.ended_at AS "endedAt",
        ps.deadline
      FROM presentations p
      JOIN users u ON u.id = p.presenter_id
      LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
      WHERE p.status IN ('ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED')
         OR p.id = (SELECT active_presentation_id FROM event_settings WHERE id = 1)
      ORDER BY p.presentation_order ASC
      LIMIT 1
    `)
  ]);

  let currentPresentation = activeRows[0] || null;
  if (!currentPresentation) {
    const { rows: nextWaiting } = await pool.query(`
      SELECT
        p.id,
        p.presenter_id AS "presenterUserId",
        u.participant_id AS "presenterParticipantId",
        u.full_name AS "presenterName",
        p.title,
        p.description,
        p.presentation_order AS "presentationOrder",
        p.duration_seconds AS "durationSeconds",
        p.understanding_period_seconds AS "understandingPeriodSeconds",
        p.status,
        p.paused_from_status AS "pausedFromStatus",
        p.remaining_seconds_when_paused AS "remainingSecondsWhenPaused",
        ps.started_at AS "startedAt",
        ps.understanding_started_at AS "understandingStartedAt",
        ps.paused_at AS "pausedAt",
        ps.ended_at AS "endedAt",
        ps.deadline
      FROM presentations p
      JOIN users u ON u.id = p.presenter_id
      LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
      WHERE p.status = 'WAITING'
      ORDER BY p.presentation_order ASC
      LIMIT 1
    `);
    currentPresentation = nextWaiting[0] || null;
  }

  const nowMs = Date.now();
  if (currentPresentation) {
    currentPresentation.remainingSeconds = computeRemainingSeconds(currentPresentation, nowMs);
    currentPresentation.investmentOpen = isInvestmentAllowedForPhase(currentPresentation, settings, nowMs);
  }

  return {
    serverTimeEpochMs: nowMs,
    settings,
    counts: countsRows[0],
    currentPresentation
  };
}

async function updateEventSettings(adminUserId, body) {
  return withTransaction(async (client) => {
    const current = await getEventSettings(client);
    const eventTitle =
      typeof body.eventTitle === 'string' && body.eventTitle.trim().length >= 3
        ? body.eventTitle.trim().slice(0, 200)
        : current.eventTitle;
    const eventDescription =
      typeof body.eventDescription === 'string'
        ? body.eventDescription.trim().slice(0, 2000)
        : current.eventDescription;

    const autoApproveRegistration =
      typeof body.autoApproveRegistration === 'boolean'
        ? body.autoApproveRegistration
        : current.autoApproveRegistration;

    const investOpenDuringActive =
      typeof body.investOpenDuringActive === 'boolean'
        ? body.investOpenDuringActive
        : current.investOpenDuringActive;

    const investOpenDuringUnderstanding =
      typeof body.investOpenDuringUnderstanding === 'boolean'
        ? body.investOpenDuringUnderstanding
        : current.investOpenDuringUnderstanding;

    if (!investOpenDuringActive && !investOpenDuringUnderstanding) {
      throw new AppError(
        'At least one phase (Presentation Active or Understanding Period) must permit investments.',
        400,
        'VALIDATION_ERROR'
      );
    }

    const defaultDurationSeconds =
      body.defaultDurationSeconds !== undefined
        ? Number(body.defaultDurationSeconds)
        : current.defaultDurationSeconds;
    const defaultUnderstandingSeconds =
      body.defaultUnderstandingSeconds !== undefined
        ? Number(body.defaultUnderstandingSeconds)
        : current.defaultUnderstandingSeconds;

    if (!Number.isInteger(defaultDurationSeconds) || defaultDurationSeconds < 10 || defaultDurationSeconds > 3600) {
      throw new AppError('defaultDurationSeconds must be a whole number between 10 and 3600.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isInteger(defaultUnderstandingSeconds) || defaultUnderstandingSeconds < 0 || defaultUnderstandingSeconds > 600) {
      throw new AppError('defaultUnderstandingSeconds must be a whole number between 0 and 600.', 400, 'VALIDATION_ERROR');
    }

    await client.query(
      `UPDATE event_settings
       SET event_title = $1,
           event_description = $2,
           auto_approve_registration = $3,
           invest_open_during_active = $4,
           invest_open_during_understanding = $5,
           default_duration_seconds = $6,
           default_understanding_seconds = $7,
           updated_at = NOW()
       WHERE id = 1`,
      [
        eventTitle,
        eventDescription,
        autoApproveRegistration,
        investOpenDuringActive,
        investOpenDuringUnderstanding,
        defaultDurationSeconds,
        defaultUnderstandingSeconds
      ]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'UPDATE_EVENT_SETTINGS',
      entityType: 'EVENT_SETTINGS',
      entityId: '1',
      details: {
        autoApproveRegistration,
        investOpenDuringActive,
        investOpenDuringUnderstanding,
        defaultDurationSeconds,
        defaultUnderstandingSeconds
      }
    });

    return getEventSettings(client);
  });
}

module.exports = {
  isInvestmentAllowedForPhase,
  computeRemainingSeconds,
  getEventSettings,
  getPublicEventSnapshot,
  updateEventSettings
};
