'use strict';

const asyncHandler = require('../utils/asyncHandler');
const rankingService = require('../services/rankingService');
const eventService = require('../services/eventService');

const getResults = asyncHandler(async (_req, res) => {
  const results = await rankingService.getPublishedResults();
  res.json({ success: true, data: results });
});

const preview = asyncHandler(async (_req, res) => {
  const data = await rankingService.previewResults();
  res.json({ success: true, data });
});

const publish = asyncHandler(async (req, res) => {
  const result = await rankingService.publishFinalResults(req.user.id);
  const io = req.app.get('io');
  if (io) {
    const snapshot = await eventService.getPublicEventSnapshot();
    io.emit('results:published', result);
    io.emit('event:statusChanged', snapshot);
  }
  res.json({ success: true, data: result });
});

module.exports = {
  getResults,
  preview,
  publish
};
