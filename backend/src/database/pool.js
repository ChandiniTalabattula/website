'use strict';

const { Pool } = require('pg');
const { env } = require('../config/env');

let poolInstance = null;

function createPoolConfig() {
  if (env.databaseUrl) {
    return {
      connectionString: env.databaseUrl,
      max: 50,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    };
  }

  return {
    host: env.pg.host,
    port: env.pg.port,
    database: env.pg.database,
    user: env.pg.user,
    password: env.pg.password,
    max: 50,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  };
}

function getPool() {
  if (!poolInstance) {
    poolInstance = new Pool(createPoolConfig());
    poolInstance.on('error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err.message);
    });
  }
  return poolInstance;
}

/**
 * Allows automated API/Socket tests to inject an isolated test database pool when NODE_ENV=test.
 */
function setPoolForTests(customPool) {
  if (!env.isTest) {
    throw new Error('setPoolForTests can only be used when NODE_ENV=test');
  }
  poolInstance = customPool;
}

async function query(text, params = []) {
  return getPool().query(text, params);
}

/**
 * Runs a callback inside an atomic PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 */
async function withTransaction(callback) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('PostgreSQL rollback error:', rollbackErr.message);
    }
    throw err;
  } finally {
    client.release();
  }
}

async function closePool() {
  if (poolInstance && typeof poolInstance.end === 'function') {
    await poolInstance.end();
    poolInstance = null;
  }
}

module.exports = {
  getPool,
  setPoolForTests,
  query,
  withTransaction,
  closePool
};
