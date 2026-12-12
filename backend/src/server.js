'use strict';

const http = require('http');
const { env, assertServerConfig } = require('./config/env');
const { getPool, closePool } = require('./database/pool');
const { createApp } = require('./app');
const { initSocketServer } = require('./sockets/socketHandler');
const { startAuthoritativeTimer, stopAuthoritativeTimer } = require('./services/timerService');
const { getLocalIPv4Addresses } = require('./utils/networkInfo');

async function startServer() {
  assertServerConfig();

  // Verify PostgreSQL connectivity at startup
  await getPool().query('SELECT 1');

  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer);
  app.set('io', io);

  startAuthoritativeTimer(io);

  httpServer.listen(env.port, env.host, () => {
    console.log('==============================================================');
    console.log(' VentureStage — Virtual Investment Game Server Started');
    console.log('==============================================================');
    console.log(` Environment : ${env.nodeEnv}`);
    console.log(` Bound Host  : ${env.host}:${env.port}`);
    console.log(` Laptop URL  : http://localhost:${env.port}`);
    const lanIps = getLocalIPv4Addresses();
    if (lanIps.length > 0) {
      lanIps.forEach((item) => {
        console.log(` Mobile URL (${item.interfaceName}): http://${item.address}:${env.port}`);
      });
    } else {
      console.log(' Mobile URL  : Check Wi-Fi IPv4 using "ipconfig" on Windows');
    }
    console.log('==============================================================');
  });

  async function gracefulShutdown(signal) {
    console.log(`\n[server] Received ${signal}. Shutting down gracefully...`);
    stopAuthoritativeTimer();
    io.close();
    httpServer.close(async () => {
      await closePool();
      console.log('[server] HTTP server and PostgreSQL pool closed.');
      process.exit(0);
    });

    setTimeout(async () => {
      await closePool();
      process.exit(1);
    }, 8000).unref();
  }

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[server] Startup failed:', err.message);
    process.exit(1);
  });
}

module.exports = { startServer };
