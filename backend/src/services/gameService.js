'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { env } = require('../config/env');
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
const { signAuthToken, getSafeUserById } = require('./authService');
const { calculatePresentationDistribution } = require('./distributionService');
const { computeFinalTopTen, computeProvisionalStandings } = require('./rankingService');
const { recordAuditLog } = require('./auditService');
const { computeRemainingSeconds } = require('./eventService');

function getBcryptRounds() {
  return env.isTest ? 4 : 10;
}

function computeReserveCap(balance, investedCount, minInvestment, minTeamsToBack) {
  if (!minTeamsToBack || minTeamsToBack <= 0) return balance;
  const need = Math.max(0, minTeamsToBack - investedCount - 1);
  return Math.max(Math.min(balance, minInvestment), balance - need * minInvestment);
}

async function enterTeam({ teamName, jntu1, jntu2 }) {
  try {
    return await withTransaction(async (client) => {
      const { rows: existingByName } = await client.query(
        `SELECT id, participant_id, full_name, member1_jntu, member2_jntu, account_status
         FROM users
         WHERE role = 'PARTICIPANT' AND LOWER(full_name) = LOWER($1)
         LIMIT 1
         FOR UPDATE`,
        [teamName]
      );

      if (existingByName.length > 0) {
        const team = existingByName[0];
        const m1 = String(team.member1_jntu || '').toUpperCase();
        const m2 = String(team.member2_jntu || '').toUpperCase();
        const samePair = (m1 === jntu1 && m2 === jntu2) || (m1 === jntu2 && m2 === jntu1);

        if (!samePair) {
          throw new AppError(
            'This team name is already registered. To re-enter, use the same JNTU numbers you registered with.',
            409,
            'TEAM_NAME_EXISTS'
          );
        }
        if (team.account_status !== ACCOUNT_STATUS.ACTIVE) {
          throw new AppError('Your team account has been deactivated. Ask an organiser.', 403, 'ACCOUNT_DEACTIVATED');
        }

        const safeUser = await getSafeUserById(team.id, client);
        const token = signAuthToken(safeUser);
        return { user: safeUser, token, isNewTeam: false };
      }

      const { rows: jntuConflict } = await client.query(
        `SELECT id FROM users
         WHERE role = 'PARTICIPANT'
           AND (UPPER(member1_jntu) IN ($1, $2) OR UPPER(member2_jntu) IN ($1, $2))
         LIMIT 1`,
        [jntu1, jntu2]
      );

      if (jntuConflict.length > 0) {
        throw new AppError(
          'These JNTU numbers are already registered with a team. Use your original team name to re-enter — the same people cannot register twice.',
          409,
          'JNTU_ALREADY_REGISTERED'
        );
      }

      const { rows: settingsRows } = await client.query(
        'SELECT starting_coins, registration_open FROM event_settings WHERE id = 1 FOR UPDATE'
      );
      const settings = settingsRows[0];
      if (!settings.registration_open) {
        throw new AppError('Registration is closed. Ask the organiser.', 403, 'REGISTRATION_CLOSED');
      }

      const { rows: nextNumRows } = await client.query(
        `SELECT COALESCE(MAX(SUBSTRING(participant_id FROM '[0-9]+')::INTEGER), 0) + 1 AS next_num
         FROM users
         WHERE role = 'PARTICIPANT' AND participant_id ~ '^T[0-9]+$'`
      );
      const nextNum = Number(nextNumRows[0].next_num || 1);
      const code = `T${String(nextNum).padStart(2, '0')}`;
      const syntheticEmail = `${code.toLowerCase()}.${crypto.randomBytes(3).toString('hex')}@team.local`;
      const randomPass = crypto.randomBytes(24).toString('hex');
      const passwordHash = await bcrypt.hash(randomPass, getBcryptRounds());
      const startCoins = Number(settings.starting_coins);

      const { rows: userRows } = await client.query(
        `INSERT INTO users
           (participant_id, full_name, email, password_hash, role, account_status, member1_jntu, member2_jntu)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [code, teamName, syntheticEmail, passwordHash, ROLES.PARTICIPANT, ACCOUNT_STATUS.ACTIVE, jntu1, jntu2]
      );
      const userId = userRows[0].id;

      await client.query(
        `INSERT INTO participant_profiles (user_id, registration_source, approved_at)
         VALUES ($1, 'SELF', NOW())`,
        [userId]
      );

      const { rows: walletRows } = await client.query(
        `INSERT INTO wallets (user_id, initial_balance, current_balance)
         VALUES ($1, $2, $2)
         RETURNING id`,
        [userId, startCoins]
      );

      if (startCoins > 0) {
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
           VALUES ($1, $2, $3, 0, $3, 'REGISTRATION', $4, 'Starting virtual coins')`,
          [walletRows[0].id, TRANSACTION_TYPES.INITIAL_GRANT, startCoins, userId]
        );
      }

      const safeUser = await getSafeUserById(userId, client);
      const token = signAuthToken(safeUser);
      return { user: safeUser, token, isNewTeam: true };
    });
  } catch (err) {
    if (err.code === '23505' || /JNTU numbers are already registered/i.test(err.message)) {
      throw new AppError(
        'Team name or JNTU numbers are already registered.',
        409,
        'DUPLICATE_TEAM'
      );
    }
    throw err;
  }
}

async function getGameState(requestUser, io = null) {
  const pool = getPool();
  const isAdmin = requestUser?.role === ROLES.ADMIN;

  const [
    { rows: settingsRows },
    { rows: teamRows },
    { rows: activeRows },
    { rows: finishedRows },
    { rows: finalRows }
  ] = await Promise.all([
    pool.query(`
      SELECT
        event_title AS "eventTitle",
        event_description AS "eventDescription",
        event_status AS "eventStatus",
        starting_coins AS "startingCoins",
        min_investment AS "minInvestment",
        default_duration_seconds AS "defaultDurationSeconds",
        min_teams_to_back AS "minTeamsToBack",
        registration_open AS "registrationOpen",
        show_leaderboard AS "showLeaderboard",
        final_results_published AS "finalResultsPublished"
      FROM event_settings WHERE id = 1
    `),
    pool.query(`
      SELECT
        u.id,
        u.participant_id AS "participantId",
        u.full_name AS "name",
        u.account_status AS "accountStatus",
        u.member1_jntu AS "member1Jntu",
        u.member2_jntu AS "member2Jntu",
        COALESCE(w.current_balance, 0) AS "balance",
        COALESCE(inv.invested_count, 0)::INTEGER AS "investedCount",
        COALESCE(inv.total_invested, 0)::INTEGER AS "totalInvested",
        COALESCE(pd.received_total, 0)::INTEGER AS "receivedTotal"
      FROM users u
      LEFT JOIN wallets w ON w.user_id = u.id
      LEFT JOIN (
        SELECT participant_id, COUNT(*) AS invested_count, SUM(amount) AS total_invested
        FROM investments
        GROUP BY participant_id
      ) inv ON inv.participant_id = u.id
      LEFT JOIN (
        SELECT presenter_id, SUM(total_invested) AS received_total
        FROM presentation_distributions
        GROUP BY presenter_id
      ) pd ON pd.presenter_id = u.id
      WHERE u.role = 'PARTICIPANT'
      ORDER BY u.id ASC
    `),
    pool.query(`
      SELECT
        p.id,
        p.presenter_id AS "presenterUserId",
        u.participant_id AS "presenterParticipantId",
        u.full_name AS "presenterName",
        p.duration_seconds AS "durationSeconds",
        p.status,
        p.paused_from_status AS "pausedFromStatus",
        p.remaining_seconds_when_paused AS "remainingSecondsWhenPaused",
        ps.deadline
      FROM presentations p
      JOIN users u ON u.id = p.presenter_id
      LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
      WHERE p.status IN ('PRESENTING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED')
      ORDER BY p.id ASC
      LIMIT 1
    `),
    pool.query(`
      SELECT
        pd.presentation_id AS "presentationId",
        pd.presenter_id AS "presenterUserId",
        u.participant_id AS "presenterParticipantId",
        u.full_name AS "presenterName",
        pd.total_invested AS "totalPot",
        pd.presenter_share AS "presenterShare",
        pd.investor_pool_distributed AS "investorPool",
        (SELECT COUNT(*)::INTEGER FROM investments i WHERE i.presentation_id = pd.presentation_id) AS "investorCount"
      FROM presentation_distributions pd
      JOIN users u ON u.id = pd.presenter_id
      ORDER BY pd.settled_at ASC, pd.id ASC
    `),
    pool.query(`
      SELECT rank, user_id AS "userId", participant_id AS "participantId", full_name AS "fullName",
             remaining_balance AS "remainingBalance", total_invested AS "totalInvested",
             investment_count AS "investmentCount"
      FROM results
      ORDER BY rank ASC, participant_id ASC
    `)
  ]);

  const settings = settingsRows[0];
  const currentRaw = activeRows[0] || null;
  const nowMs = Date.now();

  let current = null;
  if (currentRaw) {
    const { rows: curInvRows } = await pool.query(
      `SELECT
         i.id,
         i.participant_id AS "investorUserId",
         u.participant_id AS "investorParticipantId",
         u.full_name AS "investorName",
         i.amount,
         i.created_at AS "createdAt"
       FROM investments i
       JOIN users u ON u.id = i.participant_id
       WHERE i.presentation_id = $1
       ORDER BY i.created_at ASC, i.id ASC`,
      [currentRaw.id]
    );

    const pot = curInvRows.reduce((s, r) => s + Number(r.amount), 0);
    const remainingSeconds = computeRemainingSeconds(currentRaw, nowMs);
    const phase =
      currentRaw.status === PRESENTATION_STATUS.PRESENTING
        ? 'presenting'
        : currentRaw.status === PRESENTATION_STATUS.ACTIVE ||
          currentRaw.status === PRESENTATION_STATUS.PAUSED ||
          currentRaw.status === PRESENTATION_STATUS.UNDERSTANDING
        ? 'auction'
        : 'closed';

    const myInvRow =
      requestUser && requestUser.role === ROLES.PARTICIPANT
        ? curInvRows.find((r) => r.investorUserId === requestUser.id) || null
        : null;

    current = {
      id: currentRaw.id,
      presenterUserId: currentRaw.presenterUserId,
      presenterParticipantId: currentRaw.presenterParticipantId,
      presenterName: currentRaw.presenterName,
      phase,
      status: currentRaw.status,
      paused: currentRaw.status === PRESENTATION_STATUS.PAUSED,
      totalMs: Number(currentRaw.durationSeconds) * 1000,
      endEpochMs: currentRaw.deadline ? new Date(currentRaw.deadline).getTime() : null,
      remainingMs: remainingSeconds * 1000,
      pot,
      investorCount: curInvRows.length,
      myInvestment: myInvRow ? { amount: myInvRow.amount, createdAt: myInvRow.createdAt } : null,
      ...(isAdmin ? { investments: curInvRows } : {})
    };
  }

  const finishedPresenterIds = new Set(finishedRows.map((f) => f.presenterUserId));
  const teams = teamRows.map((t) => {
    let stageStatus = 'WAITING';
    if (current && current.presenterUserId === t.id) {
      stageStatus = current.phase === 'auction' ? 'AUCTION' : 'PRESENTING';
    } else if (finishedPresenterIds.has(t.id)) {
      stageStatus = 'DONE';
    }

    const base = {
      id: t.id,
      participantId: t.participantId,
      name: t.name,
      balance: t.balance,
      investedCount: t.investedCount,
      totalInvested: t.totalInvested,
      receivedTotal: t.receivedTotal,
      stageStatus
    };

    if (isAdmin) {
      base.member1Jntu = t.member1Jntu;
      base.member2Jntu = t.member2Jntu;
      base.accountStatus = t.accountStatus;
    }
    return base;
  });

  const rankingInput = teamRows.map((t) => ({
    userId: t.id,
    participantId: t.participantId,
    fullName: t.name,
    accountStatus: t.accountStatus,
    remainingBalance: t.balance,
    totalInvested: t.totalInvested,
    investmentCount: t.investedCount
  }));

  const fullStandings = computeProvisionalStandings(rankingInput, settings.minTeamsToBack);
  const leaderboardVisible = isAdmin || settings.showLeaderboard || settings.finalResultsPublished;

  const payload = {
    serverTimeEpochMs: nowMs,
    role: requestUser ? requestUser.role : null,
    me:
      requestUser && requestUser.role === ROLES.PARTICIPANT
        ? teams.find((t) => t.id === requestUser.id) || null
        : null,
    settings,
    teams,
    current,
    finished: finishedRows,
    leaderboard: leaderboardVisible ? fullStandings : [],
    finalTopTen: settings.finalResultsPublished ? finalRows : [],
    myRank:
      requestUser && requestUser.role === ROLES.PARTICIPANT
        ? (fullStandings.find((s) => s.userId === requestUser.id)?.rank || null)
        : null
  };

  if (requestUser && requestUser.role === ROLES.PARTICIPANT) {
    const { rows: myLedger } = await pool.query(
      `SELECT
         wt.id,
         wt.transaction_type AS "transactionType",
         wt.amount,
         wt.balance_before AS "balanceBefore",
         wt.balance_after AS "balanceAfter",
         wt.description,
         wt.created_at AS "createdAt"
       FROM wallet_transactions wt
       JOIN wallets w ON w.id = wt.wallet_id
       WHERE w.user_id = $1
       ORDER BY wt.created_at DESC, wt.id DESC
       LIMIT 100`,
      [requestUser.id]
    );
    payload.myLedger = myLedger;
  }

  if (isAdmin) {
    const [{ rows: allLedger }, { rows: auditLogs }] = await Promise.all([
      pool.query(`
        SELECT
          wt.id,
          u.id AS "userId",
          u.participant_id AS "participantId",
          u.full_name AS "teamName",
          wt.transaction_type AS "transactionType",
          wt.amount,
          wt.balance_before AS "balanceBefore",
          wt.balance_after AS "balanceAfter",
          wt.description,
          wt.created_at AS "createdAt"
        FROM wallet_transactions wt
        JOIN wallets w ON w.id = wt.wallet_id
        JOIN users u ON u.id = w.user_id
        ORDER BY wt.created_at DESC, wt.id DESC
        LIMIT 200
      `),
      pool.query(`
        SELECT
          al.id,
          al.action,
          al.entity_type AS "entityType",
          al.entity_id AS "entityId",
          al.details,
          al.created_at AS "createdAt",
          u.full_name AS "adminName"
        FROM audit_logs al
        JOIN users u ON u.id = al.administrator_id
        ORDER BY al.created_at DESC, al.id DESC
        LIMIT 150
      `)
    ]);

    payload.allLedger = allLedger;
    payload.auditLogs = auditLogs;
    payload.connected =
      io && typeof io.getConnectedStats === 'function'
        ? io.getConnectedStats()
        : { connectedParticipants: 0, connectedAdmins: 0 };
  }

  return payload;
}

async function startPresentationStage(adminId, presenterUserId) {
  return withTransaction(async (client) => {
    const { rows: activeRows } = await client.query(
      `SELECT id FROM presentations
       WHERE status IN ('PRESENTING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED')
       FOR UPDATE`
    );
    if (activeRows.length > 0) {
      throw new AppError('A presentation is already active on stage.', 409, 'ALREADY_ACTIVE');
    }

    const { rows: presenterRows } = await client.query(
      `SELECT id, participant_id, full_name, role, account_status
       FROM users WHERE id = $1`,
      [presenterUserId]
    );
    const presenter = presenterRows[0];
    if (!presenter || presenter.role !== ROLES.PARTICIPANT || presenter.account_status !== ACCOUNT_STATUS.ACTIVE) {
      throw new AppError('Select an active registered team to present.', 400, 'INVALID_PRESENTER');
    }

    const { rows: doneRows } = await client.query(
      `SELECT id FROM presentations WHERE presenter_id = $1`,
      [presenterUserId]
    );
    if (doneRows.length > 0) {
      throw new AppError('This team has already presented.', 409, 'ALREADY_PRESENTED');
    }

    const { rows: settingsRows } = await client.query(
      'SELECT default_duration_seconds, default_understanding_seconds FROM event_settings WHERE id = 1 FOR UPDATE'
    );
    const settings = settingsRows[0];

    const { rows: orderRows } = await client.query(
      'SELECT COALESCE(MAX(presentation_order), 0) + 1 AS next_order FROM presentations'
    );
    const nextOrder = Number(orderRows[0].next_order);

    const { rows: presInsert } = await client.query(
      `INSERT INTO presentations
         (presenter_id, title, description, presentation_order, duration_seconds, understanding_period_seconds, status)
       VALUES ($1, $2, '', $3, $4, $5, 'PRESENTING')
       RETURNING id`,
      [
        presenterUserId,
        `${presenter.full_name} Pitch`,
        nextOrder,
        settings.default_duration_seconds,
        settings.default_understanding_seconds
      ]
    );
    const presentationId = presInsert[0].id;

    await client.query(
      `INSERT INTO presentation_sessions (presentation_id, status)
       VALUES ($1, 'PRESENTING')`,
      [presentationId]
    );

    await client.query(
      `UPDATE event_settings
       SET event_status = 'LIVE', active_presentation_id = $1, updated_at = NOW()
       WHERE id = 1`,
      [presentationId]
    );

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'PRESENTATION_STARTED',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { teamName: presenter.full_name, participantId: presenter.participant_id }
    });

    return presentationId;
  });
}

async function skipPresentationStage(adminId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT p.id, u.full_name
       FROM presentations p
       JOIN users u ON u.id = p.presenter_id
       WHERE p.status = 'PRESENTING'
       FOR UPDATE OF p`
    );
    if (rows.length === 0) {
      throw new AppError('Only a team in the presenting phase (before auction opens) can be skipped.', 409, 'INVALID_TRANSITION');
    }

    await client.query(
      `UPDATE event_settings SET active_presentation_id = NULL, updated_at = NOW() WHERE id = 1`
    );
    await client.query('DELETE FROM presentations WHERE id = $1', [rows[0].id]);

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'SKIPPED_TEAM',
      entityType: 'PRESENTATION',
      entityId: rows[0].id,
      details: { teamName: rows[0].full_name }
    });
  });
}

async function openAuction(adminId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id FROM presentations WHERE status = 'PRESENTING' FOR UPDATE`
    );
    if (rows.length === 0) {
      throw new AppError('Start a presentation first before opening the auction.', 409, 'INVALID_TRANSITION');
    }
    const presentationId = rows[0].id;

    const { rows: settingsRows } = await client.query(
      'SELECT default_duration_seconds FROM event_settings WHERE id = 1'
    );
    const dur = Number(settingsRows[0].default_duration_seconds);

    await client.query(
      `UPDATE presentations
       SET status = 'ACTIVE', duration_seconds = $1, paused_from_status = NULL, remaining_seconds_when_paused = NULL, updated_at = NOW()
       WHERE id = $2`,
      [dur, presentationId]
    );

    await client.query(
      `UPDATE presentation_sessions
       SET status = 'ACTIVE',
           started_at = NOW(),
           paused_at = NULL,
           ended_at = NULL,
           deadline = NOW() + ($1 * INTERVAL '1 second'),
           updated_at = NOW()
       WHERE presentation_id = $2`,
      [dur, presentationId]
    );

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'AUCTION_OPENED',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { durationSeconds: dur }
    });
  });
}

async function pauseAuction(adminId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT p.id, p.status, ps.deadline
       FROM presentations p
       JOIN presentation_sessions ps ON ps.presentation_id = p.id
       WHERE p.status IN ('ACTIVE', 'UNDERSTANDING')
       FOR UPDATE OF p, ps`
    );
    if (rows.length === 0) {
      throw new AppError('No running auction to pause.', 409, 'INVALID_TRANSITION');
    }
    const p = rows[0];
    const remainingSeconds = computeRemainingSeconds({ status: p.status, deadline: p.deadline }, Date.now());

    await client.query(
      `UPDATE presentations
       SET status = 'PAUSED', paused_from_status = $1, remaining_seconds_when_paused = $2, updated_at = NOW()
       WHERE id = $3`,
      [p.status, remainingSeconds, p.id]
    );

    await client.query(
      `UPDATE presentation_sessions
       SET status = 'PAUSED', paused_at = NOW(), deadline = NULL, updated_at = NOW()
       WHERE presentation_id = $1`,
      [p.id]
    );

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'TIMER_PAUSED',
      entityType: 'PRESENTATION',
      entityId: p.id,
      details: { remainingSeconds }
    });
  });
}

async function resumeAuction(adminId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, paused_from_status, remaining_seconds_when_paused
       FROM presentations
       WHERE status = 'PAUSED'
       FOR UPDATE`
    );
    if (rows.length === 0) {
      throw new AppError('No paused auction to resume.', 409, 'INVALID_TRANSITION');
    }
    const p = rows[0];
    const targetStatus = p.paused_from_status || 'ACTIVE';
    const remSec = Math.max(1, Number(p.remaining_seconds_when_paused || 1));

    await client.query(
      `UPDATE presentations
       SET status = $1, paused_from_status = NULL, remaining_seconds_when_paused = NULL, updated_at = NOW()
       WHERE id = $2`,
      [targetStatus, p.id]
    );

    await client.query(
      `UPDATE presentation_sessions
       SET status = $1, paused_at = NULL, deadline = NOW() + ($2 * INTERVAL '1 second'), updated_at = NOW()
       WHERE presentation_id = $3`,
      [targetStatus, remSec, p.id]
    );

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'TIMER_RESUMED',
      entityType: 'PRESENTATION',
      entityId: p.id,
      details: { remainingSeconds: remSec }
    });
  });
}

async function adjustAuctionTimer(adminId, deltaSeconds) {
  const delta = Number(deltaSeconds);
  if (!Number.isInteger(delta) || Math.abs(delta) > 600) {
    throw new AppError('Timer adjustment must be a whole number of seconds.', 400, 'VALIDATION_ERROR');
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT p.id, p.status, p.duration_seconds, p.remaining_seconds_when_paused, ps.deadline
       FROM presentations p
       JOIN presentation_sessions ps ON ps.presentation_id = p.id
       WHERE p.status IN ('ACTIVE', 'UNDERSTANDING', 'PAUSED')
       FOR UPDATE OF p, ps`
    );
    if (rows.length === 0) {
      throw new AppError('No active auction timer to adjust.', 409, 'INVALID_TRANSITION');
    }
    const p = rows[0];

    if (p.status === 'PAUSED') {
      const nextRem = Math.max(0, Number(p.remaining_seconds_when_paused || 0) + delta);
      const nextDur = Math.max(Number(p.duration_seconds), nextRem);
      await client.query(
        `UPDATE presentations SET remaining_seconds_when_paused = $1, duration_seconds = $2, updated_at = NOW() WHERE id = $3`,
        [nextRem, nextDur, p.id]
      );
    } else {
      const currentRem = computeRemainingSeconds({ status: p.status, deadline: p.deadline }, Date.now());
      const nextRem = Math.max(0, currentRem + delta);
      const nextDur = Math.max(Number(p.duration_seconds), nextRem);
      await client.query(
        `UPDATE presentations SET duration_seconds = $1, updated_at = NOW() WHERE id = $2`,
        [nextDur, p.id]
      );
      await client.query(
        `UPDATE presentation_sessions SET deadline = NOW() + ($1 * INTERVAL '1 second'), updated_at = NOW() WHERE presentation_id = $2`,
        [nextRem, p.id]
      );
    }

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'TIMER_ADJUSTED',
      entityType: 'PRESENTATION',
      entityId: p.id,
      details: { deltaSeconds: delta }
    });
  });
}

async function restartAuctionTimer(adminId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id FROM presentations WHERE status IN ('ACTIVE', 'UNDERSTANDING', 'PAUSED') FOR UPDATE`
    );
    if (rows.length === 0) {
      throw new AppError('No active auction to restart.', 409, 'INVALID_TRANSITION');
    }
    const presentationId = rows[0].id;
    const { rows: settingsRows } = await client.query(
      'SELECT default_duration_seconds FROM event_settings WHERE id = 1'
    );
    const dur = Number(settingsRows[0].default_duration_seconds);

    await client.query(
      `UPDATE presentations
       SET status = 'ACTIVE', duration_seconds = $1, paused_from_status = NULL, remaining_seconds_when_paused = NULL, updated_at = NOW()
       WHERE id = $2`,
      [dur, presentationId]
    );
    await client.query(
      `UPDATE presentation_sessions
       SET status = 'ACTIVE', paused_at = NULL, deadline = NOW() + ($1 * INTERVAL '1 second'), updated_at = NOW()
       WHERE presentation_id = $2`,
      [dur, presentationId]
    );

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'TIMER_RESTARTED',
      entityType: 'PRESENTATION',
      entityId: presentationId,
      details: { durationSeconds: dur }
    });
  });
}

async function closeAndSettleAuctionInTx(client, presentationRow, settledByAdminId = null) {
  const { rows: existingDist } = await client.query(
    'SELECT id FROM presentation_distributions WHERE presentation_id = $1',
    [presentationRow.id]
  );
  if (existingDist.length > 0) {
    return null;
  }

  const { rows: invRows } = await client.query(
    `SELECT i.id, i.participant_id, u.participant_id AS participant_code, u.full_name, i.amount, i.created_at
     FROM investments i
     JOIN users u ON u.id = i.participant_id
     WHERE i.presentation_id = $1
     ORDER BY i.created_at ASC, i.id ASC
     FOR UPDATE OF i`,
    [presentationRow.id]
  );

  const dist = calculatePresentationDistribution(invRows);
  const userCredits = new Map();
  if (dist.presenterShare > 0) {
    userCredits.set(presentationRow.presenter_id, { presenterCredit: dist.presenterShare, investorCredit: 0 });
  }
  for (const alloc of dist.allocations) {
    if (alloc.rewardAmount > 0) {
      const e = userCredits.get(alloc.investorUserId) || { presenterCredit: 0, investorCredit: 0 };
      e.investorCredit += alloc.rewardAmount;
      userCredits.set(alloc.investorUserId, e);
    }
  }

  const affectedUserIds = Array.from(userCredits.keys());
  if (affectedUserIds.length > 0) {
    const { rows: lockedWallets } = await client.query(
      `SELECT id, user_id, current_balance FROM wallets
       WHERE user_id = ANY($1::INTEGER[])
       ORDER BY id ASC
       FOR UPDATE`,
      [affectedUserIds]
    );

    for (const wallet of lockedWallets) {
      const credit = userCredits.get(wallet.user_id);
      let bal = wallet.current_balance;

      if (credit.presenterCredit > 0) {
        const nextBal = bal + credit.presenterCredit;
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
           VALUES ($1, $2, $3, $4, $5, 'DISTRIBUTION', $6, $7)`,
          [
            wallet.id,
            TRANSACTION_TYPES.PRESENTER_REWARD,
            credit.presenterCredit,
            bal,
            nextBal,
            presentationRow.id,
            'Your presentation share (75%)'
          ]
        );
        bal = nextBal;
      }

      if (credit.investorCredit > 0) {
        const nextBal = bal + credit.investorCredit;
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
           VALUES ($1, $2, $3, $4, $5, 'DISTRIBUTION', $6, $7)`,
          [
            wallet.id,
            TRANSACTION_TYPES.INVESTOR_REWARD,
            credit.investorCredit,
            bal,
            nextBal,
            presentationRow.id,
            `Investor share from ${presentationRow.presenterName}`
          ]
        );
        bal = nextBal;
      }

      await client.query(
        'UPDATE wallets SET current_balance = $1, updated_at = NOW() WHERE id = $2',
        [bal, wallet.id]
      );
    }
  }

  for (const alloc of dist.allocations) {
    await client.query(
      'UPDATE investments SET status = $1, reward_amount = $2 WHERE id = $3',
      [INVESTMENT_STATUS.SETTLED, alloc.rewardAmount, alloc.investmentId]
    );
  }

  await client.query(
    `INSERT INTO presentation_distributions
       (presentation_id, presenter_id, total_invested, presenter_share, investor_pool, investor_pool_distributed, unallocated_dust, settled_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      presentationRow.id,
      presentationRow.presenter_id,
      dist.totalInvested,
      dist.presenterShare,
      dist.investorPool,
      dist.investorPoolDistributed,
      dist.unallocatedDust,
      settledByAdminId
    ]
  );

  await client.query(
    `UPDATE presentations
     SET status = 'COMPLETED', paused_from_status = NULL, remaining_seconds_when_paused = NULL, updated_at = NOW()
     WHERE id = $1`,
    [presentationRow.id]
  );
  await client.query(
    `UPDATE presentation_sessions
     SET status = 'COMPLETED', ended_at = COALESCE(ended_at, NOW()), deadline = NULL, paused_at = NULL, updated_at = NOW()
     WHERE presentation_id = $1`,
    [presentationRow.id]
  );

  const { rows: remainingTeams } = await client.query(
    `SELECT COUNT(*)::INTEGER AS rem
     FROM users u
     WHERE u.role = 'PARTICIPANT' AND u.account_status = 'ACTIVE'
       AND NOT EXISTS (SELECT 1 FROM presentations p WHERE p.presenter_id = u.id AND p.status = 'COMPLETED')`
  );
  const nextEventStatus = remainingTeams[0].rem === 0 ? EVENT_STATUS.COMPLETED : EVENT_STATUS.LIVE;

  await client.query(
    `UPDATE event_settings SET active_presentation_id = NULL, event_status = $1, updated_at = NOW() WHERE id = 1`,
    [nextEventStatus]
  );

  if (settledByAdminId) {
    await recordAuditLog(client, {
      administratorId: settledByAdminId,
      action: 'AUCTION_CLOSED',
      entityType: 'PRESENTATION',
      entityId: presentationRow.id,
      details: { presenter: presentationRow.presenterName, totalPot: dist.totalInvested }
    });
  }

  return dist;
}

async function closeCurrentAuction(adminId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT p.*, u.full_name AS "presenterName"
       FROM presentations p
       JOIN users u ON u.id = p.presenter_id
       WHERE p.status IN ('ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED')
       FOR UPDATE OF p`
    );
    if (rows.length === 0) {
      throw new AppError('No active auction to close.', 409, 'INVALID_TRANSITION');
    }
    return closeAndSettleAuctionInTx(client, rows[0], adminId);
  });
}

async function submitMathClubInvestment(actorUser, { amount, onBehalfOfUserId = null }) {
  const investorUserId =
    actorUser.role === ROLES.ADMIN && onBehalfOfUserId
      ? Number(onBehalfOfUserId)
      : actorUser.id;

  try {
    return await withTransaction(async (client) => {
      const { rows: userRows } = await client.query(
        'SELECT id, participant_id, full_name, role, account_status FROM users WHERE id = $1',
        [investorUserId]
      );
      const investor = userRows[0];
      if (!investor || investor.role !== ROLES.PARTICIPANT || investor.account_status !== ACCOUNT_STATUS.ACTIVE) {
        throw new AppError('Only active teams can invest.', 403, 'FORBIDDEN');
      }

      const { rows: settingsRows } = await client.query('SELECT * FROM event_settings WHERE id = 1');
      const settings = settingsRows[0];

      // Shared row lock on presentation lets all eligible participants invest concurrently
      // while each participant's wallet row is exclusively locked FOR UPDATE below.
      const { rows: presRows } = await client.query(
        `SELECT p.*, ps.deadline, (ps.deadline > NOW()) AS "deadlineOpen",
                pres.full_name AS "presenterName"
         FROM presentations p
         JOIN users pres ON pres.id = p.presenter_id
         LEFT JOIN presentation_sessions ps ON ps.presentation_id = p.id
         WHERE p.status IN ('ACTIVE', 'UNDERSTANDING')
         FOR SHARE OF p`
      );
      const pres = presRows[0];
      if (!pres || !pres.deadlineOpen) {
        throw new AppError('The auction is not open right now.', 409, 'INVESTMENT_WINDOW_CLOSED');
      }

      if (pres.presenter_id === investorUserId) {
        throw new AppError('You are presenting, so you cannot invest in your own team.', 403, 'SELF_INVESTMENT_FORBIDDEN');
      }

      if (!Number.isInteger(amount) || amount < settings.min_investment) {
        throw new AppError(`Please enter at least ${settings.min_investment} coins.`, 400, 'INVALID_AMOUNT');
      }

      const { rows: dupInv } = await client.query(
        `SELECT id FROM investments
         WHERE participant_id = $1 AND (presentation_id = $2 OR presenter_id = $3)
         LIMIT 1`,
        [investorUserId, pres.id, pres.presenter_id]
      );
      if (dupInv.length > 0) {
        throw new AppError('You already invested in this team.', 409, 'DUPLICATE_INVESTMENT');
      }

      const { rows: walletRows } = await client.query(
        'SELECT id, current_balance FROM wallets WHERE user_id = $1 FOR UPDATE',
        [investorUserId]
      );
      const wallet = walletRows[0];
      if (amount > wallet.current_balance) {
        throw new AppError(`You only have ${wallet.current_balance} coins.`, 400, 'INSUFFICIENT_BALANCE');
      }

      const { rows: countRows } = await client.query(
        'SELECT COUNT(*)::INTEGER AS cnt FROM investments WHERE participant_id = $1',
        [investorUserId]
      );
      const investedCount = countRows[0].cnt;
      const cap = computeReserveCap(
        wallet.current_balance,
        investedCount,
        settings.min_investment,
        settings.min_teams_to_back
      );

      if (amount > cap) {
        const need = Math.max(0, settings.min_teams_to_back - investedCount - 1);
        throw new AppError(
          `The most you can invest now is ${cap} coins, so you can still back ${need} more team${need === 1 ? '' : 's'} with at least ${settings.min_investment} each.`,
          400,
          'RESERVE_CAP_EXCEEDED'
        );
      }

      const balBefore = wallet.current_balance;
      const balAfter = balBefore - amount;

      await client.query('UPDATE wallets SET current_balance = $1, updated_at = NOW() WHERE id = $2', [
        balAfter,
        wallet.id
      ]);

      const { rows: invInsert } = await client.query(
        `INSERT INTO investments (participant_id, presentation_id, presenter_id, amount, status)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, amount, created_at AS "createdAt"`,
        [investorUserId, pres.id, pres.presenter_id, amount, INVESTMENT_STATUS.CONFIRMED]
      );

      await client.query(
        `INSERT INTO wallet_transactions
           (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
         VALUES ($1, $2, $3, $4, $5, 'INVESTMENT', $6, $7)`,
        [
          wallet.id,
          TRANSACTION_TYPES.INVESTMENT_DEBIT,
          amount,
          balBefore,
          balAfter,
          invInsert[0].id,
          `Invested in ${pres.presenterName}`
        ]
      );

      if (actorUser.role === ROLES.ADMIN) {
        await recordAuditLog(client, {
          administratorId: actorUser.id,
          action: 'ADMIN_INVEST_ON_BEHALF',
          entityType: 'INVESTMENT',
          entityId: invInsert[0].id,
          details: { team: investor.full_name, presenter: pres.presenterName, amount }
        });
      }

      const { rows: poolRows } = await client.query(
        `SELECT COALESCE(SUM(amount), 0)::INTEGER AS "pot", COUNT(*)::INTEGER AS "investorCount"
         FROM investments
         WHERE presentation_id = $1`,
        [pres.id]
      );

      return {
        investorUserId,
        presentationId: pres.id,
        presenterName: pres.presenterName,
        investment: {
          ...invInsert[0],
          investorUserId,
          investorName: investor.full_name
        },
        balance: balAfter,
        pot: poolRows[0].pot,
        investorCount: poolRows[0].investorCount
      };
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError('You already invested in this team.', 409, 'DUPLICATE_INVESTMENT');
    }
    throw err;
  }
}

async function updateGameSettings(adminId, body) {
  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM event_settings WHERE id = 1 FOR UPDATE');
    const s = rows[0];

    const eventTitle =
      typeof body.eventTitle === 'string' && body.eventTitle.trim().length >= 2
        ? body.eventTitle.trim().slice(0, 200)
        : s.event_title;
    const dur = body.dur !== undefined ? Number(body.dur) : s.default_duration_seconds;
    const min = body.min !== undefined ? Number(body.min) : s.min_investment;
    const minTeams = body.minTeams !== undefined ? Number(body.minTeams) : s.min_teams_to_back;
    const start = body.start !== undefined ? Number(body.start) : s.starting_coins;
    const regOpen = typeof body.regOpen === 'boolean' ? body.regOpen : s.registration_open;
    const showLB = typeof body.showLB === 'boolean' ? body.showLB : s.show_leaderboard;

    if (!Number.isInteger(dur) || dur < 10 || dur > 3600) {
      throw new AppError('Auction time must be between 10 and 3600 seconds.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isInteger(min) || min < 1) {
      throw new AppError('Minimum investment must be at least 1.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isInteger(minTeams) || minTeams < 0) {
      throw new AppError('Teams to back must be 0 or greater.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isInteger(start) || start < 0) {
      throw new AppError('Starting coins must be 0 or greater.', 400, 'VALIDATION_ERROR');
    }

    await client.query(
      `UPDATE event_settings
       SET event_title = $1,
           default_duration_seconds = $2,
           min_investment = $3,
           min_teams_to_back = $4,
           starting_coins = $5,
           registration_open = $6,
           show_leaderboard = $7,
           updated_at = NOW()
       WHERE id = 1`,
      [eventTitle, dur, min, minTeams, start, regOpen, showLB]
    );

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'UPDATE_SETTINGS',
      entityType: 'EVENT_SETTINGS',
      entityId: '1',
      details: { eventTitle, dur, min, minTeams, start, regOpen, showLB }
    });
  });
}

async function updateTeamByAdmin(adminId, teamUserId, body) {
  try {
    return await withTransaction(async (client) => {
      const { rows: uRows } = await client.query(
        'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE',
        [teamUserId, ROLES.PARTICIPANT]
      );
      const team = uRows[0];
      if (!team) throw new AppError('Team not found.', 404, 'NOT_FOUND');

      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : team.full_name;
      const m1 = typeof body.m1 === 'string' && body.m1.trim() ? body.m1.trim().toUpperCase().slice(0, 20) : team.member1_jntu;
      const m2 = typeof body.m2 === 'string' && body.m2.trim() ? body.m2.trim().toUpperCase().slice(0, 20) : team.member2_jntu;

      if (m1 && m2 && m1 === m2) {
        throw new AppError('The two JNTU numbers must be different.', 400, 'VALIDATION_ERROR');
      }

      await client.query(
        `UPDATE users SET full_name = $1, member1_jntu = $2, member2_jntu = $3, updated_at = NOW() WHERE id = $4`,
        [name, m1, m2, teamUserId]
      );

      if (body.bal !== undefined) {
        const nextBal = Number(body.bal);
        if (!Number.isInteger(nextBal) || nextBal < 0) {
          throw new AppError('Coin balance must be a non-negative integer.', 400, 'VALIDATION_ERROR');
        }
        const { rows: wRows } = await client.query(
          'SELECT id, current_balance FROM wallets WHERE user_id = $1 FOR UPDATE',
          [teamUserId]
        );
        const wallet = wRows[0];
        if (wallet && wallet.current_balance !== nextBal) {
          const diff = Math.abs(nextBal - wallet.current_balance);
          await client.query('UPDATE wallets SET current_balance = $1, updated_at = NOW() WHERE id = $2', [
            nextBal,
            wallet.id
          ]);
          await client.query(
            `INSERT INTO wallet_transactions
               (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
             VALUES ($1, $2, $3, $4, $5, 'AUDIT', $6, $7)`,
            [
              wallet.id,
              TRANSACTION_TYPES.ADMIN_ADJUSTMENT,
              diff,
              wallet.current_balance,
              nextBal,
              adminId,
              `Admin adjusted ${name} balance from ${wallet.current_balance} to ${nextBal}`
            ]
          );
          await recordAuditLog(client, {
            administratorId: adminId,
            action: 'ADMIN_ADJUST_COINS',
            entityType: 'USER',
            entityId: teamUserId,
            details: { team: name, before: wallet.current_balance, after: nextBal }
          });
        }
      }

      if (name !== team.full_name || m1 !== team.member1_jntu || m2 !== team.member2_jntu) {
        await recordAuditLog(client, {
          administratorId: adminId,
          action: 'ADMIN_EDIT_TEAM',
          entityType: 'USER',
          entityId: teamUserId,
          details: { name, m1, m2 }
        });
      }
    });
  } catch (err) {
    if (err.code === '23505' || /JNTU numbers are already registered/i.test(err.message)) {
      throw new AppError('Team name or JNTU number conflicts with another team.', 409, 'DUPLICATE_TEAM');
    }
    throw err;
  }
}

async function deleteTeamByAdmin(adminId, teamUserId) {
  return withTransaction(async (client) => {
    const { rows: uRows } = await client.query(
      'SELECT id, full_name FROM users WHERE id = $1 AND role = $2 FOR UPDATE',
      [teamUserId, ROLES.PARTICIPANT]
    );
    if (!uRows[0]) throw new AppError('Team not found.', 404, 'NOT_FOUND');

    const [{ rows: invRows }, { rows: presRows }] = await Promise.all([
      client.query('SELECT id FROM investments WHERE participant_id = $1 OR presenter_id = $1 LIMIT 1', [teamUserId]),
      client.query('SELECT id FROM presentations WHERE presenter_id = $1 LIMIT 1', [teamUserId])
    ]);
    if (invRows.length > 0 || presRows.length > 0) {
      throw new AppError('Cannot delete a team that has already presented or made investments.', 409, 'TEAM_HAS_ACTIVITY');
    }

    await client.query(
      `DELETE FROM wallet_transactions WHERE wallet_id IN (SELECT id FROM wallets WHERE user_id = $1)`,
      [teamUserId]
    );
    await client.query('DELETE FROM users WHERE id = $1', [teamUserId]);

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'REMOVE_TEAM',
      entityType: 'USER',
      entityId: teamUserId,
      details: { teamName: uRows[0].full_name }
    });
  });
}

async function publishFinalTopTen(adminId) {
  return withTransaction(async (client) => {
    const { rows: settingsRows } = await client.query('SELECT * FROM event_settings WHERE id = 1 FOR UPDATE');
    const settings = settingsRows[0];
    if (settings.final_results_published) {
      throw new AppError('Final Top 10 is already published.', 409, 'ALREADY_PUBLISHED');
    }

    const { rows: activePres } = await client.query(
      `SELECT id FROM presentations WHERE status <> 'COMPLETED' LIMIT 1`
    );
    const { rows: unpresentedTeams } = await client.query(
      `SELECT COUNT(*)::INTEGER AS cnt
       FROM users u
       WHERE u.role = 'PARTICIPANT' AND u.account_status = 'ACTIVE'
         AND NOT EXISTS (SELECT 1 FROM presentations p WHERE p.presenter_id = u.id AND p.status = 'COMPLETED')`
    );
    if (activePres.length > 0 || unpresentedTeams[0].cnt > 0) {
      throw new AppError(
        'Cannot publish Final Top 10 until every team has completed its presentation.',
        409,
        'PRESENTATIONS_INCOMPLETE'
      );
    }

    const { rows: statsRows } = await client.query(`
      SELECT
        u.id AS "userId",
        u.participant_id AS "participantId",
        u.full_name AS "fullName",
        u.account_status AS "accountStatus",
        COALESCE(w.current_balance, 0) AS "remainingBalance",
        COALESCE(SUM(i.amount), 0)::INTEGER AS "totalInvested",
        COUNT(i.id)::INTEGER AS "investmentCount"
      FROM users u
      LEFT JOIN wallets w ON w.user_id = u.id
      LEFT JOIN investments i ON i.participant_id = u.id
      WHERE u.role = 'PARTICIPANT'
      GROUP BY u.id, u.participant_id, u.full_name, u.account_status, w.current_balance
    `);

    const topTen = computeFinalTopTen(statsRows, settings.min_teams_to_back);
    await client.query('DELETE FROM results');

    for (const entry of topTen) {
      await client.query(
        `INSERT INTO results (rank, user_id, participant_id, full_name, remaining_balance, total_invested, investment_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          entry.rank,
          entry.userId,
          entry.participantId,
          entry.fullName,
          entry.remainingBalance,
          entry.totalInvested,
          entry.investmentCount
        ]
      );
    }

    await client.query(
      `UPDATE event_settings
       SET event_status = 'COMPLETED',
           final_results_published = TRUE,
           final_results_published_at = NOW(),
           final_results_published_by = $1,
           updated_at = NOW()
       WHERE id = 1`,
      [adminId]
    );

    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'PUBLISH_FINAL_TOP10',
      entityType: 'RESULTS',
      entityId: 'TOP_10',
      details: { count: topTen.length }
    });

    return topTen;
  });
}

async function unpublishFinalTopTen(adminId) {
  return withTransaction(async (client) => {
    await client.query('DELETE FROM results');
    await client.query(
      `UPDATE event_settings
       SET final_results_published = FALSE,
           final_results_published_at = NULL,
           final_results_published_by = NULL,
           updated_at = NOW()
       WHERE id = 1`
    );
    await recordAuditLog(client, {
      administratorId: adminId,
      action: 'HIDE_FINAL_TOP10',
      entityType: 'RESULTS',
      entityId: 'TOP_10',
      details: {}
    });
  });
}

async function resetGame(adminId, mode) {
  return withTransaction(async (client) => {
    const { rows: settingsRows } = await client.query('SELECT starting_coins FROM event_settings WHERE id = 1 FOR UPDATE');
    const startCoins = Number(settingsRows[0].starting_coins);

    await client.query('DELETE FROM results');
    await client.query('DELETE FROM presentation_distributions');
    await client.query('DELETE FROM investments');
    await client.query('DELETE FROM presentation_sessions');
    await client.query('DELETE FROM presentations');
    await client.query('DELETE FROM wallet_transactions');
    await client.query(
      `UPDATE event_settings
       SET event_status = 'UPCOMING',
           active_presentation_id = NULL,
           final_results_published = FALSE,
           final_results_published_at = NULL,
           final_results_published_by = NULL,
           updated_at = NOW()
       WHERE id = 1`
    );

    if (mode === 'clear_all') {
      await client.query(`DELETE FROM users WHERE role = 'PARTICIPANT'`);
      await recordAuditLog(client, {
        administratorId: adminId,
        action: 'CLEAR_ALL_TEAMS',
        entityType: 'EVENT',
        entityId: '1',
        details: {}
      });
    } else {
      const { rows: wallets } = await client.query(
        `SELECT w.id, w.user_id FROM wallets w JOIN users u ON u.id = w.user_id WHERE u.role = 'PARTICIPANT' FOR UPDATE`
      );
      for (const w of wallets) {
        await client.query(
          'UPDATE wallets SET initial_balance = $1, current_balance = $1, updated_at = NOW() WHERE id = $2',
          [startCoins, w.id]
        );
        if (startCoins > 0) {
          await client.query(
            `INSERT INTO wallet_transactions
               (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
             VALUES ($1, $2, $3, 0, $3, 'REGISTRATION', $4, 'Starting virtual coins (event reset)')`,
            [w.id, TRANSACTION_TYPES.INITIAL_GRANT, startCoins, w.user_id]
          );
        }
      }
      await recordAuditLog(client, {
        administratorId: adminId,
        action: 'RESET_EVENT_KEEP_TEAMS',
        entityType: 'EVENT',
        entityId: '1',
        details: { teamsReset: wallets.length }
      });
    }
  });
}

module.exports = {
  computeReserveCap,
  enterTeam,
  getGameState,
  startPresentationStage,
  skipPresentationStage,
  openAuction,
  pauseAuction,
  resumeAuction,
  adjustAuctionTimer,
  restartAuctionTimer,
  closeAndSettleAuctionInTx,
  closeCurrentAuction,
  submitMathClubInvestment,
  updateGameSettings,
  updateTeamByAdmin,
  deleteTeamByAdmin,
  publishFinalTopTen,
  unpublishFinalTopTen,
  resetGame
};
