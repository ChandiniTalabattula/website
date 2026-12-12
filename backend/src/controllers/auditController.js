'use strict';

const asyncHandler = require('../utils/asyncHandler');
const auditService = require('../services/auditService');

const listLogs = asyncHandler(async (req, res) => {
  const logs = await auditService.listAuditLogs({ limit: req.query.limit });
  res.json({ success: true, data: { logs } });
});

module.exports = { listLogs };
