'use strict';

const { ACCOUNT_STATUS, GAME_RULES, PRESENTATION_STATUS } = require('../config/constants');
const { getPool, withTransaction } = require('../database/pool');
const AppError = require('../utils/AppError');
const { recordAuditLog } = require('./auditService');

/**
 * Pure ranking function implementing confirmed Top 10 rules:
 * 1. Exclude participants who never invested (investmentCount === 0) or are deactivated.
 * 2. Primary criterion: highest remaining virtual coin balance.
 * 3. Secondary criterion: highest total investment amount.
 * 4. Complete tie (same remaining balance AND same total investment): shared competition rank (1, 2, 3, 3, 5).
 */
function computeFinalTopTen(participantStats, minTeamsRequired = 1) {
  const minRequired = Math.max(1, Number(minTeamsRequired ?? 1));
  const eligible = participantStats
    .filter(
      (p) =>
        p.accountStatus === ACCOUNT_STATUS.ACTIVE &&
        Number(p.investmentCount) >= minRequired &&
        Number(p.totalInvested) > 0
    )
    .map((p) => ({
      userId: p.userId,
      participantId: p.participantId,
      fullName: p.fullName,
      remainingBalance: Number(p.remainingBalance),
      totalInvested: Number(p.totalInvested),
      investmentCount: Number(p.investmentCount)
    }));

  eligible.sort((a, b) => {
    if (b.remainingBalance !== a.remainingBalance) {
      return b.remainingBalance - a.remainingBalance;
    }
    if (b.totalInvested !== a.totalInvested) {
      return b.totalInvested - a.totalInvested;
    }
    return String(a.participantId).localeCompare(String(b.participantId));
  });

  const ranked = [];
  for (let i = 0; i < eligible.length; i += 1) {
    const curr = eligible[i];
    let rank = i + 1;
    if (i > 0) {
      const prev = eligible[i - 1];
      if (curr.remainingBalance === prev.remainingBalance && curr.totalInvested === prev.totalInvested) {
        rank = ranked[i - 1].rank;
      }
    }
    ranked.push({
      rank,
      ...curr
    });
  }

  return ranked.slice(0, GAME_RULES.TOP_RESULTS_LIMIT);
}

/**
 * Provisional standings during the live event (before final publication).
 */
function computeProvisionalStandings(participantStats, minTeamsRequired = 1) {
  const minRequired = Math.max(1, Number(minTeamsRequired ?? 1));
  const active = participantStats
    .filter((p) => p.accountStatus === ACCOUNT_STATUS.ACTIVE)
    .map((p) => ({
      userId: p.userId,
      participantId: p.participantId,
      fullName: p.fullName,
      remainingBalance: Number(p.remainingBalance),
      totalInvested: Number(p.totalInvested),
      investmentCount: Number(p.investmentCount),
      eligible: Number(p.investmentCount) >= minRequired && Number(p.totalInvested) > 0
    }));

  active.sort((a, b) => {
    if (b.remainingBalance !== a.remainingBalance) {
      return b.remainingBalance - a.remainingBalance;
    }
    if (b.totalInvested !== a.totalInvested) {
      return b.totalInvested - a.totalInvested;
    }
    return String(a.participantId).localeCompare(String(b.participantId));
  });

  const standings = [];
  for (let i = 0; i < active.length; i += 1) {
    const curr = active[i];
    let rank = i + 1;
    if (i > 0) {
      const prev = active[i - 1];
      if (curr.remainingBalance === prev.remainingBalance && curr.totalInvested === prev.totalInvested) {
        rank = standings[i - 1].rank;
      }
    }
    standings.push({ rank, ...curr });
  }
  return standings;
}

async function fetchParticipantRankingStats(clientOrPool) {
  const { rows } = await clientOrPool.query(`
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
  return rows;
}

async function previewResults() {
  const pool = getPool();
  const [{ rows: settingsRows }, { rows: presCounts }, stats] = await Promise.all([
    pool.query('SELECT event_status, final_results_published, final_results_published_at FROM event_settings WHERE id = 1'),
    pool.query(`
      SELECT
        COUNT(*)::INTEGER AS total,
        COUNT(*) FILTER (WHERE status = $1)::INTEGER AS completed
      FROM presentations
    `, [PRESENTATION_STATUS.COMPLETED]),
    fetchParticipantRankingStats(pool)
  ]);

  const settings = settingsRows[0];
  const counts = presCounts[0];
  const allCompleted = counts.total > 0 && counts.total === counts.completed;

  return {
    allPresentationsCompleted: allCompleted,
    totalPresentations: counts.total,
    completedPresentations: counts.completed,
    finalResultsPublished: settings.final_results_published,
    finalResultsPublishedAt: settings.final_results_published_at,
    topTen: computeFinalTopTen(stats),
    provisionalStandings: computeProvisionalStandings(stats)
  };
}

async function publishFinalResults(adminUserId) {
  return withTransaction(async (client) => {
    const { rows: settingsRows } = await client.query(
      'SELECT * FROM event_settings WHERE id = 1 FOR UPDATE'
    );
    const settings = settingsRows[0];

    if (settings.final_results_published) {
      throw new AppError('Final results have already been published.', 409, 'ALREADY_PUBLISHED');
    }

    const { rows: presCounts } = await client.query(`
      SELECT
        COUNT(*)::INTEGER AS total,
        COUNT(*) FILTER (WHERE status = $1)::INTEGER AS completed
      FROM presentations
    `, [PRESENTATION_STATUS.COMPLETED]);

    const counts = presCounts[0];
    if (counts.total === 0) {
      throw new AppError('Cannot publish results when no presentations exist.', 400, 'NO_PRESENTATIONS');
    }
    if (counts.completed < counts.total) {
      throw new AppError(
        `Cannot publish final results yet. ${counts.total - counts.completed} presentation(s) remain incomplete.`,
        409,
        'PRESENTATIONS_INCOMPLETE'
      );
    }

    const stats = await fetchParticipantRankingStats(client);
    const topTen = computeFinalTopTen(stats);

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

    const { rows: updatedSettings } = await client.query(
      `UPDATE event_settings
       SET event_status = 'COMPLETED',
           final_results_published = TRUE,
           final_results_published_at = NOW(),
           final_results_published_by = $1,
           updated_at = NOW()
       WHERE id = 1
       RETURNING final_results_published_at`,
      [adminUserId]
    );

    await recordAuditLog(client, {
      administratorId: adminUserId,
      action: 'PUBLISH_FINAL_RESULTS',
      entityType: 'RESULTS',
      entityId: 'TOP_10',
      details: { count: topTen.length }
    });

    return {
      published: true,
      publishedAt: updatedSettings[0].final_results_published_at,
      topTen
    };
  });
}

async function getPublishedResults() {
  const pool = getPool();
  const { rows: settingsRows } = await pool.query(
    'SELECT final_results_published, final_results_published_at, event_status FROM event_settings WHERE id = 1'
  );
  const settings = settingsRows[0];

  if (!settings.final_results_published) {
    const stats = await fetchParticipantRankingStats(pool);
    return {
      published: false,
      publishedAt: null,
      eventStatus: settings.event_status,
      topTen: [],
      provisionalStandings: computeProvisionalStandings(stats)
    };
  }

  const { rows: resultRows } = await pool.query(`
    SELECT rank, participant_id AS "participantId", full_name AS "fullName",
           remaining_balance AS "remainingBalance", total_invested AS "totalInvested",
           investment_count AS "investmentCount", published_at AS "publishedAt"
    FROM results
    ORDER BY rank ASC, participant_id ASC
  `);

  return {
    published: true,
    publishedAt: settings.final_results_published_at,
    eventStatus: settings.event_status,
    topTen: resultRows
  };
}

module.exports = {
  computeFinalTopTen,
  computeProvisionalStandings,
  previewResults,
  publishFinalResults,
  getPublishedResults
};
