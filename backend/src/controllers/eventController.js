'use strict';

const asyncHandler = require('../utils/asyncHandler');
const eventService = require('../services/eventService');
const { getPool } = require('../database/pool');

const getStatus = asyncHandler(async (_req, res) => {
  const snapshot = await eventService.getPublicEventSnapshot();
  res.json({ success: true, data: snapshot });
});

const getAdminOverview = asyncHandler(async (req, res) => {
  const pool = getPool();
  const [snapshot, { rows: investTotals }, { rows: recentActivities }] = await Promise.all([
    eventService.getPublicEventSnapshot(),
    pool.query(`
      SELECT
        COALESCE(SUM(amount), 0)::INTEGER AS "totalCoinsInvested",
        COUNT(*)::INTEGER AS "totalInvestmentsCount",
        COUNT(DISTINCT participant_id)::INTEGER AS "uniqueInvestorsCount"
      FROM investments
    `),
    pool.query(`
      SELECT
        i.id,
        i.amount,
        i.status,
        i.created_at AS "createdAt",
        inv.participant_id AS "investorParticipantId",
        inv.full_name AS "investorName",
        pres.participant_id AS "presenterParticipantId",
        p.title AS "presentationTitle"
      FROM investments i
      JOIN users inv ON inv.id = i.participant_id
      JOIN users pres ON pres.id = i.presenter_id
      JOIN presentations p ON p.id = i.presentation_id
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT 15
    `)
  ]);

  const io = req.app.get('io');
  const connected = io && typeof io.getConnectedStats === 'function'
    ? io.getConnectedStats()
    : { connectedParticipants: 0, connectedAdmins: 0, totalSockets: 0 };

  res.json({
    success: true,
    data: {
      ...snapshot,
      investmentMetrics: investTotals[0],
      connected,
      recentActivities
    }
  });
});

const updateSettings = asyncHandler(async (req, res) => {
  const updated = await eventService.updateEventSettings(req.user.id, req.body || {});
  const snapshot = await eventService.getPublicEventSnapshot();

  const io = req.app.get('io');
  if (io) {
    io.emit('event:statusChanged', snapshot);
  }

  res.json({
    success: true,
    data: { settings: updated }
  });
});

module.exports = {
  getStatus,
  getAdminOverview,
  updateSettings
};
