'use strict';

const {
  ROLES,
  ACCOUNT_STATUS,
  PRESENTATION_STATUS,
  INVESTMENT_STATUS,
  TRANSACTION_TYPES,
  EVENT_STATUS
} = require('../config/constants');
const { getPool, withTransaction } = require('../database/pool');
const AppError = require('../utils/AppError');
const { recordAuditLog } = require('./auditService');
const { calculatePresentationDistribution } = require('./distributionService');
const { computeRemainingSeconds, isInvestmentAllowedForPhase, getEventSettings } = require('./eventService');

const ALLOWED_TRANSITIONS = Object.freeze({
  START: [PRESENTATION_STATUS.WAITING],
  PAUSE: [PRESENTATION_STATUS.ACTIVE, PRESENTATION_STATUS.UNDERSTANDING],
  RESUME: [PRESENTATION_STATUS.PAUSED],
  START_UNDERSTANDING: [PRESENTATION_STATUS.ACTIVE, PRESENTATION_STATUS.PAUSED],
  CLOSE_INVESTMENTS: [
    PRESENTATION_STATUS.ACTIVE,
    PRESENTATION_STATUS.UNDERSTANDING,
    PRESENTATION_STATUS.PAUSED
  ],
  COMPLETE_SETTLE: [PRESENTATION_STATUS.INVESTMENT_CLOSED]
});

function canTransition(currentStatus, action) {
  const allowed = ALLOWED_TRANSITIONS[action];
  return Array.isArray(allowed) && allowed.includes(currentStatus);
}

async function fetchPresentationById(clientOrPool, id) {
  const { rows } = await clientOrPool.query(
    `SELECT
       p.id,
       p.presenter_id AS "presenterUserId",
       u.participant_id AS "presenterParticipantId",
       u.full_name AS "presenterName",
       u.account_status AS "presenterAccountStatus",
       p.title,
       p.description,
       p.presentation_order AS "presentationOrder",
       p.duration_seconds AS "durationSeconds",
       p.understanding_period_seconds AS "understandingPeriodSeconds",
       p.status,
       p.paused_from_status AS "pausedFromStatus",
       p.remaining_seconds_when_paused AS "remainingSecondsWhenPaused",
       p.created_at AS "createdAt",
       p.updated_at AS "updatedAt",
       ps.started_at AS "startedAt",
       ps.understanding_started_at AS "understandingStartedAt",
       ps.paused_at AS "pausedAt",
       ps.ended_at AS "endedAt",
       ps.deadline
     FROM presentations p
     JOIN users u ON u.id = p.presenter_id
     LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
     WHERE p.id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function listPresentations() {
  const pool = getPool();
  const [settings, { rows }] = await Promise.all([
    getEventSettings(pool),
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
        ps.deadline,
        COALESCE(inv.total_invested, 0)::INTEGER AS "totalInvested",
        COALESCE(inv.investor_count, 0)::INTEGER AS "investorCount",
        pd.presenter_share AS "presenterShare",
        pd.investor_pool AS "investorPool",
        pd.investor_pool_distributed AS "investorPoolDistributed",
        pd.settled_at AS "settledAt"
      FROM presentations p
      JOIN users u ON u.id = p.presenter_id
      LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
      LEFT JOIN (
        SELECT presentation_id, SUM(amount) AS total_invested, COUNT(*) AS investor_count
        FROM investments
        GROUP BY presentation_id
      ) inv ON inv.presentation_id = p.id
      LEFT JOIN presentation_distributions pd ON pd.presentation_id = p.id
      ORDER BY p.presentation_order ASC
    `)
  ]);

  const nowMs = Date.now();
  return rows.map((row) => ({
    ...row,
    remainingSeconds: computeRemainingSeconds(row, nowMs),
    investmentOpen: isInvestmentAllowedForPhase(row, settings, nowMs)
  }));
}

async function createPresentation(adminUserId, input) {
  try {
    return await withTransaction(async (client) => {
      const { rows: presenterRows } = await client.query(
        'SELECT id, participant_id, role, account_status FROM users WHERE id = $1',
        [input.presenterId]
      );
      const presenter = presenterRows[0];
      if (!presenter || presenter.role !== ROLES.PARTICIPANT) {
        throw new AppError('Assigned presenter must be a registered participant.', 400, 'INVALID_PRESENTER');
      }
      if (presenter.account_status === ACCOUNT_STATUS.DEACTIVATED) {
        throw new AppError('Cannot assign a deactivated participant as presenter.', 400, 'PRESENTER_DEACTIVATED');
      }

      const { rows: createdRows } = await client.query(
        `INSERT INTO presentations
           (presenter_id, title, description, presentation_order, duration_seconds, understanding_period_seconds)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          input.presenterId,
          input.title,
          input.description,
          input.presentationOrder,
          input.durationSeconds,
          input.understandingPeriodSeconds
        ]
      );
      const presentationId = createdRows[0].id;

      await client.query(
        `INSERT INTO presentation_sessions (presentation_id, status)
         VALUES ($1, 'WAITING')`,
        [presentationId]
      );

      await client.query(
        `UPDATE event_settings
         SET active_presentation_id = COALESCE(active_presentation_id, $1),
             updated_at = NOW()
         WHERE id = 1`,
        [presentationId]
      );

      await recordAuditLog(client, {
        administratorId: adminUserId,
        action: 'CREATE_PRESENTATION',
        entityType: 'PRESENTATION',
        entityId: presentationId,
        details: {
          presenterId: input.presenterId,
          title: input.title,
          presentationOrder: input.presentationOrder
        }
      });

      return fetchPresentationById(client, presentationId);
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError(
        'A presentation already exists for this presenter or presentation order number.',
        409,
        'DUPLICATE_PRESENTATION'
      );
    }
    throw err;
  }
}

async function updatePresentation(adminUserId, presentationId, updates) {
  try {
    return await withTransaction(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM presentations WHERE id = $1 FOR UPDATE',
        [presentationId]
      );
      const current = rows[0];
      if (!current) {
        throw new AppError('Presentation not found.', 404, 'NOT_FOUND');
      }
      if (current.status !== PRESENTATION_STATUS.WAITING) {
        throw new AppError(
          'Only presentations in WAITING status can be edited.',
          409,
          'PRESENTATION_LOCKED'
        );
      }

      if (updates.presenterId !== undefined) {
        const { rows: pRows } = await client.query(
          'SELECT id, role, account_status FROM users WHERE id = $1',
          [updates.presenterId]
        );
        if (!pRows[0] || pRows[0].role !== ROLES.PARTICIPANT) {
          throw new AppError('Assigned presenter must be a registered participant.', 400, 'INVALID_PRESENTER');
        }
        if (pRows[0].account_status === ACCOUNT_STATUS.DEACTIVATED) {
          throw new AppError('Cannot assign a deactivated participant as presenter.', 400, 'PRESENTER_DEACTIVATED');
        }
      }

      await client.query(
        `UPDATE presentations
         SET presenter_id = $1,
             title = $2,
             description = $3,
             presentation_order = $4,
             duration_seconds = $5,
             understanding_period_seconds = $6,
             updated_at = NOW()
         WHERE id = $7`,
        [
          updates.presenterId ?? current.presenter_id,
          updates.title ?? current.title,
          updates.description ?? current.description,
          updates.presentationOrder ?? current.presentation_order,
          updates.durationSeconds ?? current.duration_seconds,
          updates.understandingPeriodSeconds ?? current.understanding_period_seconds,
          presentationId
        ]
      );

      await recordAuditLog(client, {
        administratorId: adminUserId,
        action: 'UPDATE_PRESENTATION',
        entityType: 'PRESENTATION',
        entityId: presentationId,
        details: updates
      });

      return fetchPresentationById(client, presentationId);
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError(
        'Duplicate presenter assignment or presentation order.',
        409,
        'DUPLICATE_PRESENTATION'
      );
    }
    throw err;
  }
}

async function startPresentation(adminUserId, presentationId) {
  return withTransaction(async (client) => {
    await client.query('SELECT id FROM event_settings WHERE id = 1 FOR UPDATE');

    const { rows: activeRows } = await client.query(
      `SELECT id, title, status FROM presentations
       WHERE status IN ('ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED')
       FOR UPDATE`
    );
    if (activeRows.length > 0) {
      throw new AppError(
        `Another presentation ("${activeRows[0].title}") is currently in progress (${activeRows[0].status}). Complete it before starting another.`,
        409,
        'ANOTHER_PRESENTATION_ACTIVE'
      );
    }

    const { rows: targetRows } = await client.query(
      'SELECT * FROM presentations WHERE id = $1 FOR UPDATE',
      [presentationId]
    );
    const target = targetRows[0];
    if (!target) {
      throw new AppError('Presentation not found.', 404, 'NOT_FOUND');
    }
    if (!canTransition(target.status, 'START')) {
      throw new AppError(`Cannot start a presentation with status ${target.status}.`, 409, 'INVALID_TRANSITION');
    }

    // Enforce sequential order: all lower presentation_order items must be COMPLETED
    const { rows: earlierIncomplete } = await client.query(
      `SELECT id, title, presentation_order, status
       FROM presentations
       WHERE presentation_order < $1 AND status <> 'COMPLETED'
       ORDER BY presentation_order ASC
       LIMIT 1`,
      [target.presentation_order]
    );
    if (earlierIncomplete.length > 0) {
      throw new AppError(
        `Sequential order enforced: Presentation #${earlierIncomplete[0].presentation_order} ("${earlierIncomplete[0].title}") must be completed first.`,
        409,
        'SEQUENTIAL_ORDER_VIOLATION'
      );
    }

    const { rows: presenterRows } = await client.query(
      'SELECT account_status FROM users WHERE id = $1',
      [target.presenter_id]
    );
    if (!presenterRows[0] || presenterRows[0].account_status !== ACCOUNT_STATUS.ACTIVE) {
      throw new AppError(
        'Presenter account must be ACTIVE before starting their presentation.',
        409,
        'PRESENTER_NOT_ACTIVE'
      );
    }

    await client.query(
      `UPDATE presentations
       SET status = 'ACTIVE',
           paused_from_status = NULL,
           remaining_seconds_when_paused = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [presentationId]
    );

    await client.query(
      `INSERT INTO presentation_sessions (presentation_id, started_at, understanding_started_at, paused_at, ended_at, deadline, status, updated_at)
       VALUES ($1, NOW(), NULL, NULL, NULL, NOW() + ($2 * INTERVAL '1 second'), 'ACTIVE', NOW())
       ON CONFLICT (presentation_id) DO UPDATE
         SET started_at = NOW(),
             understanding_started_at = NULL,
             paused_at = NULL,
             ended_at = NULL,
             deadline = NOW() + ($2 * INTERVAL '1 second'),
             status = 'ACTIVE',
             updated_at = NOW()`,
      [presentationId, target.duration_seconds]
    );

    await client.query(
      `UPDATE event_settings
       SET event_status = 'LIVE',
           active_presentation_id = $1,
           updated_at = NOW()
       WHERE id = 1`,
      [presentationId]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'START_PRESENTATION',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { title: target.title, durationSeconds: target.duration_seconds }
    });

    return fetchPresentationById(client, presentationId);
  });
}

async function pausePresentation(adminUserId, presentationId) {
  return withTransaction(async (client) => {
    const { rows: pRows } = await client.query(
      `SELECT p.*, ps.deadline
       FROM presentations p
       LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
       WHERE p.id = $1
       FOR UPDATE OF p`,
      [presentationId]
    );
    const p = pRows[0];
    if (!p) throw new AppError('Presentation not found.', 404, 'NOT_FOUND');

    if (!canTransition(p.status, 'PAUSE')) {
      throw new AppError(`Cannot pause presentation in ${p.status} status.`, 409, 'INVALID_TRANSITION');
    }

    const remainingSeconds = computeRemainingSeconds({ status: p.status, deadline: p.deadline }, Date.now());

    await client.query(
      `UPDATE presentations
       SET status = 'PAUSED',
           paused_from_status = $1,
           remaining_seconds_when_paused = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [p.status, remainingSeconds, presentationId]
    );

    await client.query(
      `UPDATE presentation_sessions
       SET paused_at = NOW(),
           deadline = NULL,
           status = 'PAUSED',
           updated_at = NOW()
       WHERE presentation_id = $1`,
      [presentationId]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'PAUSE_PRESENTATION',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { pausedFrom: p.status, remainingSeconds }
    });

    return fetchPresentationById(client, presentationId);
  });
}

async function resumePresentation(adminUserId, presentationId) {
  return withTransaction(async (client) => {
    const { rows: pRows } = await client.query(
      'SELECT * FROM presentations WHERE id = $1 FOR UPDATE',
      [presentationId]
    );
    const p = pRows[0];
    if (!p) throw new AppError('Presentation not found.', 404, 'NOT_FOUND');

    if (!canTransition(p.status, 'RESUME')) {
      throw new AppError(`Cannot resume presentation in ${p.status} status.`, 409, 'INVALID_TRANSITION');
    }

    const resumeToStatus = p.paused_from_status || PRESENTATION_STATUS.ACTIVE;
    const remainingSeconds = Math.max(1, Number(p.remaining_seconds_when_paused || 0));

    await client.query(
      `UPDATE presentations
       SET status = $1,
           paused_from_status = NULL,
           remaining_seconds_when_paused = NULL,
           updated_at = NOW()
       WHERE id = $2`,
      [resumeToStatus, presentationId]
    );

    await client.query(
      `UPDATE presentation_sessions
       SET paused_at = NULL,
           deadline = NOW() + ($1 * INTERVAL '1 second'),
           status = $2,
           updated_at = NOW()
       WHERE presentation_id = $3`,
      [remainingSeconds, resumeToStatus, presentationId]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'RESUME_PRESENTATION',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { resumedTo: resumeToStatus, remainingSeconds }
    });

    return fetchPresentationById(client, presentationId);
  });
}

async function startUnderstandingPeriod(adminUserId, presentationId) {
  return withTransaction(async (client) => {
    const { rows: pRows } = await client.query(
      'SELECT * FROM presentations WHERE id = $1 FOR UPDATE',
      [presentationId]
    );
    const p = pRows[0];
    if (!p) throw new AppError('Presentation not found.', 404, 'NOT_FOUND');

    if (!canTransition(p.status, 'START_UNDERSTANDING')) {
      throw new AppError(
        `Cannot move to understanding period from ${p.status} status.`,
        409,
        'INVALID_TRANSITION'
      );
    }

    const nextStatus =
      p.understanding_period_seconds > 0
        ? PRESENTATION_STATUS.UNDERSTANDING
        : PRESENTATION_STATUS.INVESTMENT_CLOSED;

    await client.query(
      `UPDATE presentations
       SET status = $1,
           paused_from_status = NULL,
           remaining_seconds_when_paused = NULL,
           updated_at = NOW()
       WHERE id = $2`,
      [nextStatus, presentationId]
    );

    if (nextStatus === PRESENTATION_STATUS.UNDERSTANDING) {
      await client.query(
        `UPDATE presentation_sessions
         SET understanding_started_at = NOW(),
             paused_at = NULL,
             deadline = NOW() + ($1 * INTERVAL '1 second'),
             status = 'UNDERSTANDING',
             updated_at = NOW()
         WHERE presentation_id = $2`,
        [p.understanding_period_seconds, presentationId]
      );
    } else {
      await client.query(
        `UPDATE presentation_sessions
         SET ended_at = NOW(),
             paused_at = NULL,
             deadline = NULL,
             status = 'INVESTMENT_CLOSED',
             updated_at = NOW()
         WHERE presentation_id = $1`,
        [presentationId]
      );
    }

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'START_UNDERSTANDING_PERIOD',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { nextStatus, understandingSeconds: p.understanding_period_seconds }
    });

    return fetchPresentationById(client, presentationId);
  });
}

async function endPresentationAndCloseInvestments(adminUserId, presentationId) {
  return withTransaction(async (client) => {
    const { rows: pRows } = await client.query(
      'SELECT * FROM presentations WHERE id = $1 FOR UPDATE',
      [presentationId]
    );
    const p = pRows[0];
    if (!p) throw new AppError('Presentation not found.', 404, 'NOT_FOUND');

    if (!canTransition(p.status, 'CLOSE_INVESTMENTS')) {
      throw new AppError(`Cannot close investments from ${p.status} status.`, 409, 'INVALID_TRANSITION');
    }

    await client.query(
      `UPDATE presentations
       SET status = 'INVESTMENT_CLOSED',
           paused_from_status = NULL,
           remaining_seconds_when_paused = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [presentationId]
    );

    await client.query(
      `UPDATE presentation_sessions
       SET ended_at = NOW(),
           paused_at = NULL,
           deadline = NULL,
           status = 'INVESTMENT_CLOSED',
           updated_at = NOW()
       WHERE presentation_id = $1`,
      [presentationId]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'CLOSE_INVESTMENTS',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { previousStatus: p.status }
    });

    return fetchPresentationById(client, presentationId);
  });
}

async function getDistributionPreview(presentationId) {
  const pool = getPool();
  const presentation = await fetchPresentationById(pool, presentationId);
  if (!presentation) {
    throw new AppError('Presentation not found.', 404, 'NOT_FOUND');
  }

  const { rows: invRows } = await pool.query(
    `SELECT
       i.id,
       i.participant_id,
       u.participant_id AS participant_code,
       u.full_name,
       i.amount,
       i.status,
       i.reward_amount,
       i.created_at
     FROM investments i
     JOIN users u ON u.id = i.participant_id
     WHERE i.presentation_id = $1
     ORDER BY i.created_at ASC, i.id ASC`,
    [presentationId]
  );

  const { rows: settledRows } = await pool.query(
    'SELECT * FROM presentation_distributions WHERE presentation_id = $1',
    [presentationId]
  );

  const calc = calculatePresentationDistribution(invRows);
  return {
    presentation,
    isSettled: settledRows.length > 0,
    settledRecord: settledRows[0] || null,
    ...calc
  };
}

async function completeAndSettlePresentation(adminUserId, presentationId) {
  return withTransaction(async (client) => {
    const { rows: pRows } = await client.query(
      'SELECT * FROM presentations WHERE id = $1 FOR UPDATE',
      [presentationId]
    );
    const p = pRows[0];
    if (!p) throw new AppError('Presentation not found.', 404, 'NOT_FOUND');

    if (!canTransition(p.status, 'COMPLETE_SETTLE')) {
      throw new AppError(
        `Presentation must be in INVESTMENT_CLOSED status before settling and completing (currently ${p.status}).`,
        409,
        'INVALID_TRANSITION'
      );
    }

    const { rows: existingDist } = await client.query(
      'SELECT id FROM presentation_distributions WHERE presentation_id = $1',
      [presentationId]
    );
    if (existingDist.length > 0) {
      throw new AppError('Distribution for this presentation is already settled.', 409, 'ALREADY_SETTLED');
    }

    const { rows: invRows } = await client.query(
      `SELECT
         i.id,
         i.participant_id,
         u.participant_id AS participant_code,
         u.full_name,
         i.amount,
         i.created_at
       FROM investments i
       JOIN users u ON u.id = i.participant_id
       WHERE i.presentation_id = $1
       ORDER BY i.created_at ASC, i.id ASC
       FOR UPDATE OF i`,
      [presentationId]
    );

    const dist = calculatePresentationDistribution(invRows);

    // Collect all user IDs whose wallets will be credited and lock them in deterministic wallet.id order
    const userCredits = new Map();
    if (dist.presenterShare > 0) {
      userCredits.set(p.presenter_id, {
        presenterCredit: dist.presenterShare,
        investorCredit: 0
      });
    }
    for (const alloc of dist.allocations) {
      if (alloc.rewardAmount > 0) {
        const entry = userCredits.get(alloc.investorUserId) || { presenterCredit: 0, investorCredit: 0 };
        entry.investorCredit += alloc.rewardAmount;
        userCredits.set(alloc.investorUserId, entry);
      }
    }

    const affectedUserIds = Array.from(userCredits.keys());
    if (affectedUserIds.length > 0) {
      const { rows: lockedWallets } = await client.query(
        `SELECT id, user_id, current_balance
         FROM wallets
         WHERE user_id = ANY($1::INTEGER[])
         ORDER BY id ASC
         FOR UPDATE`,
        [affectedUserIds]
      );

      for (const wallet of lockedWallets) {
        const creditInfo = userCredits.get(wallet.user_id);
        let runningBalance = wallet.current_balance;

        if (creditInfo.presenterCredit > 0) {
          const nextBal = runningBalance + creditInfo.presenterCredit;
          await client.query(
            `INSERT INTO wallet_transactions
               (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
             VALUES ($1, $2, $3, $4, $5, 'DISTRIBUTION', $6, $7)`,
            [
              wallet.id,
              TRANSACTION_TYPES.PRESENTER_REWARD,
              creditInfo.presenterCredit,
              runningBalance,
              nextBal,
              presentationId,
              `75% Presenter distribution for "${p.title}"`
            ]
          );
          runningBalance = nextBal;
        }

        if (creditInfo.investorCredit > 0) {
          const nextBal = runningBalance + creditInfo.investorCredit;
          await client.query(
            `INSERT INTO wallet_transactions
               (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
             VALUES ($1, $2, $3, $4, $5, 'DISTRIBUTION', $6, $7)`,
            [
              wallet.id,
              TRANSACTION_TYPES.INVESTOR_REWARD,
              creditInfo.investorCredit,
              runningBalance,
              nextBal,
              presentationId,
              `25% Proportional investor reward for "${p.title}"`
            ]
          );
          runningBalance = nextBal;
        }

        await client.query(
          `UPDATE wallets
           SET current_balance = $1, updated_at = NOW()
           WHERE id = $2`,
          [runningBalance, wallet.id]
        );
      }
    }

    for (const alloc of dist.allocations) {
      await client.query(
        `UPDATE investments
         SET status = $1, reward_amount = $2
         WHERE id = $3`,
        [INVESTMENT_STATUS.SETTLED, alloc.rewardAmount, alloc.investmentId]
      );
    }

    await client.query(
      `INSERT INTO presentation_distributions
         (presentation_id, presenter_id, total_invested, presenter_share, investor_pool, investor_pool_distributed, unallocated_dust, settled_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        presentationId,
        p.presenter_id,
        dist.totalInvested,
        dist.presenterShare,
        dist.investorPool,
        dist.investorPoolDistributed,
        dist.unallocatedDust,
        adminUserId
      ]
    );

    await client.query(
      `UPDATE presentations
       SET status = 'COMPLETED', updated_at = NOW()
       WHERE id = $1`,
      [presentationId]
    );

    await client.query(
      `UPDATE presentation_sessions
       SET status = 'COMPLETED', updated_at = NOW()
       WHERE presentation_id = $1`,
      [presentationId]
    );

    // Pick next waiting presentation pointer (does not auto-start it)
    const { rows: nextRows } = await client.query(
      `SELECT id FROM presentations
       WHERE status = 'WAITING'
       ORDER BY presentation_order ASC
       LIMIT 1`
    );
    const nextPresId = nextRows[0]?.id || null;
    const nextEventStatus = nextPresId ? EVENT_STATUS.LIVE : EVENT_STATUS.COMPLETED;

    await client.query(
      `UPDATE event_settings
       SET active_presentation_id = $1,
           event_status = $2,
           updated_at = NOW()
       WHERE id = 1`,
      [nextPresId, nextEventStatus]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'COMPLETE_AND_SETTLE_PRESENTATION',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: {
        totalInvested: dist.totalInvested,
        presenterShare: dist.presenterShare,
        investorPoolDistributed: dist.investorPoolDistributed,
        unallocatedDust: dist.unallocatedDust
      }
    });

    const completedPresentation = await fetchPresentationById(client, presentationId);
    return {
      presentation: completedPresentation,
      distribution: dist,
      affectedUserIds,
      nextPresentationId: nextPresId,
      eventStatus: nextEventStatus
    };
  });
}

async function advanceToNextPresentation(adminUserId) {
  return withTransaction(async (client) => {
    const { rows: blocking } = await client.query(
      `SELECT id, title, status FROM presentations
       WHERE status IN ('ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED')`
    );
    if (blocking.length > 0) {
      throw new AppError(
        `Finish and settle "${blocking[0].title}" before advancing to the next presentation.`,
        409,
        'CURRENT_NOT_COMPLETED'
      );
    }

    const { rows: nextRows } = await client.query(
      `SELECT id, title, presentation_order FROM presentations
       WHERE status = 'WAITING'
       ORDER BY presentation_order ASC
       LIMIT 1`
    );
    const next = nextRows[0] || null;

    await client.query(
      `UPDATE event_settings
       SET active_presentation_id = $1,
           event_status = CASE WHEN $1 IS NULL THEN 'COMPLETED' ELSE event_status END,
           updated_at = NOW()
       WHERE id = 1`,
      [next ? next.id : null]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'ADVANCE_NEXT_PRESENTATION',
      entityType: 'EVENT_SETTINGS',
      entityId: '1',
      details: { nextPresentationId: next ? next.id : null }
    });

    return next ? fetchPresentationById(client, next.id) : null;
  });
}

module.exports = {
  ALLOWED_TRANSITIONS,
  canTransition,
  fetchPresentationById,
  listPresentations,
  createPresentation,
  updatePresentation,
  startPresentation,
  pausePresentation,
  resumePresentation,
  startUnderstandingPeriod,
  endPresentationAndCloseInvestments,
  getDistributionPreview,
  completeAndSettlePresentation,
  advanceToNextPresentation
};
