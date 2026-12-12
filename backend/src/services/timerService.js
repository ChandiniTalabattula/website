'use strict';

const { PRESENTATION_STATUS } = require('../config/constants');
const { withTransaction, getPool } = require('../database/pool');
const { computeRemainingSeconds, getPublicEventSnapshot } = require('./eventService');

let timerHandle = null;
let ticking = false;

/**
 * Checks PostgreSQL for any active/understanding presentation whose authoritative deadline has passed.
 * Transitions state atomically and broadcasts timer ticks or phase transitions via Socket.IO.
 */
async function processAuthoritativeTick(io) {
  if (ticking) return;
  ticking = true;

  try {
    const transitioned = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT p.id, p.status, p.understanding_period_seconds, ps.deadline
         FROM presentations p
         JOIN presentation_sessions ps ON ps.presentation_id = p.id
         WHERE p.status IN ('ACTIVE', 'UNDERSTANDING')
           AND ps.deadline IS NOT NULL
           AND ps.deadline <= NOW()
         FOR UPDATE OF p, ps`
      );

      if (rows.length === 0) return null;

      const p = rows[0];
      if (p.status === PRESENTATION_STATUS.ACTIVE) {
        if (p.understanding_period_seconds > 0) {
          await client.query(
            `UPDATE presentations SET status = 'UNDERSTANDING', updated_at = NOW() WHERE id = $1`,
            [p.id]
          );
          await client.query(
            `UPDATE presentation_sessions
             SET status = 'UNDERSTANDING',
                 understanding_started_at = NOW(),
                 deadline = NOW() + ($1 * INTERVAL '1 second'),
                 updated_at = NOW()
             WHERE presentation_id = $2`,
            [p.understanding_period_seconds, p.id]
          );
          return { presentationId: p.id, eventName: 'presentation:understanding' };
        }

        await client.query(
          `UPDATE presentations SET status = 'INVESTMENT_CLOSED', updated_at = NOW() WHERE id = $1`,
          [p.id]
        );
        await client.query(
          `UPDATE presentation_sessions
           SET status = 'INVESTMENT_CLOSED',
               ended_at = NOW(),
               deadline = NULL,
               updated_at = NOW()
           WHERE presentation_id = $1`,
          [p.id]
        );
        return { presentationId: p.id, eventName: 'presentation:ended' };
      }

      if (p.status === PRESENTATION_STATUS.UNDERSTANDING) {
        await client.query(
          `UPDATE presentations SET status = 'INVESTMENT_CLOSED', updated_at = NOW() WHERE id = $1`,
          [p.id]
        );
        await client.query(
          `UPDATE presentation_sessions
           SET status = 'INVESTMENT_CLOSED',
               ended_at = NOW(),
               deadline = NULL,
               updated_at = NOW()
           WHERE presentation_id = $1`,
          [p.id]
        );
        return { presentationId: p.id, eventName: 'presentation:ended' };
      }

      return null;
    });

    if (transitioned && io) {
      const snapshot = await getPublicEventSnapshot();
      io.emit(transitioned.eventName, snapshot);
      io.emit('event:statusChanged', snapshot);
      return;
    }

    // Emit regular 1-second authoritative timer heartbeat if presentation is live
    if (io) {
      const { rows: liveRows } = await getPool().query(
        `SELECT p.id, p.status, p.remaining_seconds_when_paused AS "remainingSecondsWhenPaused", ps.deadline
         FROM presentations p
         JOIN presentation_sessions ps ON ps.presentation_id = p.id
         WHERE p.status IN ('ACTIVE', 'UNDERSTANDING')
         LIMIT 1`
      );
      if (liveRows[0]) {
        const nowMs = Date.now();
        const pres = liveRows[0];
        io.emit('timer:tick', {
          presentationId: pres.id,
          status: pres.status,
          remainingSeconds: computeRemainingSeconds(pres, nowMs),
          deadlineEpochMs: pres.deadline ? new Date(pres.deadline).getTime() : null,
          serverTimeEpochMs: nowMs
        });
      }
    }
  } catch (err) {
    console.error('[timer] Tick error:', err.message);
  } finally {
    ticking = false;
  }
}

function startAuthoritativeTimer(io) {
  if (timerHandle) return;
  // Run immediately once on startup so expired deadlines recover after server restart
  processAuthoritativeTick(io);
  timerHandle = setInterval(() => {
    processAuthoritativeTick(io);
  }, 1000);
}

function stopAuthoritativeTimer() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

module.exports = {
  processAuthoritativeTick,
  startAuthoritativeTimer,
  stopAuthoritativeTimer
};
