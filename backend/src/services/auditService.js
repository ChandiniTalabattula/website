'use strict';

const { getPool } = require('../database/pool');

async function recordAuditLog(clientOrPool, { administratorId, action, entityType, entityId = '', details = {} }) {
  await clientOrPool.query(
    `INSERT INTO audit_logs (administrator_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [administratorId, action, entityType, String(entityId), JSON.stringify(details)]
  );
}

async function listAuditLogs({ limit = 100 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 500);
  const { rows } = await getPool().query(
    `SELECT
       al.id,
       al.action,
       al.entity_type AS "entityType",
       al.entity_id AS "entityId",
       al.details,
       al.created_at AS "createdAt",
       u.full_name AS "adminName",
       u.email AS "adminEmail"
     FROM audit_logs al
     JOIN users u ON u.id = al.administrator_id
     ORDER BY al.created_at DESC, al.id DESC
     LIMIT $1`,
    [safeLimit]
  );
  return rows;
}

module.exports = {
  recordAuditLog,
  listAuditLogs
};
