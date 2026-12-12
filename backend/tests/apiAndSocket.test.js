'use strict';

/**
 * Automated HTTP REST + Auth/RBAC + Concurrency + Socket.IO Real-Time Test Suite.
 * Uses the real Express app, real JWT cookies, real bcrypt hashing, real Socket.IO server/client,
 * and the in-memory PostgreSQL pool test helper (run `npm run test:db` for live PostgreSQL tests).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_only_jwt_secret_key_32_characters_long';

const { setPoolForTests, getPool } = require('../src/database/pool');
const { createInMemoryPgPool } = require('./helpers/inMemoryPgPool');
const { createApp } = require('../src/app');
const { initSocketServer } = require('../src/sockets/socketHandler');

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out waiting for socket event: ${eventName}`)), timeoutMs);
    socket.once(eventName, (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });
}

test('Full-stack API + Auth/RBAC + Concurrency + Socket.IO real-time lifecycle', async () => {
  const memPool = createInMemoryPgPool();
  setPoolForTests(memPool);

  // Seed 2 fixed administrators
  const adminHash = await bcrypt.hash('AdminPass!23', 4);
  await getPool().query(
    `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [null, 'Lead Admin', 'admin1@test.local', adminHash, 'ADMIN', 'ACTIVE']
  );
  await getPool().query(
    `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [null, 'Audit Admin', 'admin2@test.local', adminHash, 'ADMIN', 'ACTIVE']
  );

  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer);
  app.set('io', io);

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const adminAgent = request.agent(httpServer);
  const p1Agent = request.agent(httpServer);
  const p2Agent = request.agent(httpServer);

  let adminSocket;
  let p2Socket;

  try {
    // 1. Admin authentication & RBAC check (email+password and password-only)
    const badAdminLogin = await adminAgent
      .post('/api/auth/login/admin')
      .send({ email: 'admin1@test.local', password: 'WrongPassword' });
    assert.equal(badAdminLogin.status, 401);

    const badPwOnlyAdminLogin = await request(httpServer)
      .post('/api/auth/login/admin')
      .send({ password: 'WrongPassword' });
    assert.equal(badPwOnlyAdminLogin.status, 401);

    const pwOnlyAdminLogin = await request(httpServer)
      .post('/api/auth/login/admin')
      .send({ password: 'AdminPass!23' });
    assert.equal(pwOnlyAdminLogin.status, 200);
    assert.equal(pwOnlyAdminLogin.body.data.user.role, 'ADMIN');

    const adminLoginRes = await adminAgent
      .post('/api/auth/login/admin')
      .send({ email: 'admin1@test.local', password: 'AdminPass!23' });
    assert.equal(adminLoginRes.status, 200);
    assert.equal(adminLoginRes.body.data.user.role, 'ADMIN');

    // 2. Self-registration (pending approval) + duplicate rejection + admin activation
    const regP1 = await request(httpServer).post('/api/auth/register').send({
      fullName: 'Aarav Sharma',
      participantId: 'P001',
      email: 'p1@college.edu',
      password: 'UserPass123'
    });
    assert.equal(regP1.status, 201);
    assert.equal(regP1.body.data.pendingApproval, true);
    assert.equal(regP1.body.data.user.currentBalance, 0);

    const dupReg = await request(httpServer).post('/api/auth/register').send({
      fullName: 'Duplicate',
      participantId: 'P001',
      email: 'other@college.edu',
      password: 'UserPass123'
    });
    assert.equal(dupReg.status, 409);

    // Pending participant cannot log in before admin approval
    const pendingLogin = await p1Agent
      .post('/api/auth/login/participant')
      .send({ identifier: 'P001', password: 'UserPass123' });
    assert.equal(pendingLogin.status, 403);

    // Admin activates P001 -> receives 1,000 coins
    const activateRes = await adminAgent
      .patch(`/api/participants/${regP1.body.data.user.id}/status`)
      .send({ accountStatus: 'ACTIVE' });
    assert.equal(activateRes.status, 200);
    assert.equal(activateRes.body.data.participant.currentBalance, 1000);

    // Admin creates P002 already activated
    const createP2 = await adminAgent.post('/api/participants').send({
      fullName: 'Priya Nair',
      participantId: 'P002',
      email: 'p2@college.edu',
      password: 'UserPass123',
      activateImmediately: true
    });
    assert.equal(createP2.status, 201);
    assert.equal(createP2.body.data.participant.currentBalance, 1000);

    // Participants log in
    const p1Login = await p1Agent
      .post('/api/auth/login/participant')
      .send({ identifier: 'P001', password: 'UserPass123' });
    assert.equal(p1Login.status, 200);

    const p2Login = await p2Agent
      .post('/api/auth/login/participant')
      .send({ identifier: 'P002', password: 'UserPass123' });
    assert.equal(p2Login.status, 200);

    // RBAC: Participant cannot call admin endpoints
    const forbiddenPres = await p2Agent.post('/api/presentations').send({
      presenterId: regP1.body.data.user.id,
      title: 'Hack Attempt',
      presentationOrder: 1
    });
    assert.equal(forbiddenPres.status, 403);

    // 3. Connect authenticated Socket.IO clients
    const adminCookie = adminLoginRes.headers['set-cookie'][0].split(';')[0];
    const p2Cookie = p2Login.headers['set-cookie'][0].split(';')[0];

    adminSocket = ioClient(baseUrl, { extraHeaders: { cookie: adminCookie }, transports: ['websocket'] });
    p2Socket = ioClient(baseUrl, { extraHeaders: { cookie: p2Cookie }, transports: ['websocket'] });

    await Promise.all([waitForEvent(adminSocket, 'connect'), waitForEvent(p2Socket, 'connect')]);

    // 4. Admin creates & starts presentation #1 -> Socket.IO notifies participant mobile
    const presCreate = await adminAgent.post('/api/presentations').send({
      presenterId: regP1.body.data.user.id,
      title: 'Solar Microgrids',
      description: 'Campus energy solution',
      presentationOrder: 1,
      durationSeconds: 120,
      understandingPeriodSeconds: 30
    });
    assert.equal(presCreate.status, 201);
    const presId = presCreate.body.data.presentation.id;

    // Cannot invest before presentation starts
    const preStartInv = await p2Agent
      .post('/api/investments')
      .send({ presentationId: presId, amount: 200, confirmed: true });
    assert.equal(preStartInv.status, 409);

    const startedEventPromise = waitForEvent(p2Socket, 'presentation:started');
    const startRes = await adminAgent.post(`/api/presentations/${presId}/start`).send();
    assert.equal(startRes.status, 200);
    const startedSnapshot = await startedEventPromise;
    assert.equal(startedSnapshot.currentPresentation.status, 'ACTIVE');

    // 5. Validation & self-investment & duplicate & concurrent race protection
    const selfInv = await p1Agent
      .post('/api/investments')
      .send({ presentationId: presId, amount: 100, confirmed: true });
    assert.equal(selfInv.status, 403);

    const fracInv = await p2Agent
      .post('/api/investments')
      .send({ presentationId: presId, amount: 150.5, confirmed: true });
    assert.equal(fracInv.status, 400);

    const belowMin = await p2Agent
      .post('/api/investments')
      .send({ presentationId: presId, amount: 50, confirmed: true });
    assert.equal(belowMin.status, 400);

    const adminFeedPromise = waitForEvent(adminSocket, 'investment:created');
    const p2WalletPromise = waitForEvent(p2Socket, 'wallet:updated');

    // Concurrent 600-coin bids from P002 -> only 1 succeeds, 1 rejected
    const [raceA, raceB] = await Promise.all([
      p2Agent.post('/api/investments').send({ presentationId: presId, amount: 600, confirmed: true }),
      p2Agent.post('/api/investments').send({ presentationId: presId, amount: 600, confirmed: true })
    ]);
    const statuses = [raceA.status, raceB.status].sort();
    assert.equal(statuses[0], 201);
    assert.ok([400, 409].includes(statuses[1]), `Expected 400 or 409, got ${statuses[1]}`);

    const adminFeed = await adminFeedPromise;
    const p2WalletEvt = await p2WalletPromise;
    assert.equal(adminFeed.investment.amount, 600);
    assert.equal(p2WalletEvt.currentBalance, 400);

    // 6. Pause, Resume, End, Settle 75%/25%, Publish Top 10
    assert.equal((await adminAgent.post(`/api/presentations/${presId}/pause`).send()).status, 200);
    assert.equal((await adminAgent.post(`/api/presentations/${presId}/resume`).send()).status, 200);

    const endedPromise = waitForEvent(p2Socket, 'presentation:ended');
    assert.equal((await adminAgent.post(`/api/presentations/${presId}/end`).send()).status, 200);
    await endedPromise;

    const completeRes = await adminAgent.post(`/api/presentations/${presId}/complete`).send();
    assert.equal(completeRes.status, 200);
    // 600 pool => Presenter P001 +450 (1450), Investor P002 +150 (550)
    assert.equal(completeRes.body.data.distribution.presenterShare, 450);
    assert.equal(completeRes.body.data.distribution.investorPoolDistributed, 150);

    const resultsPublishedPromise = waitForEvent(p2Socket, 'results:published');
    const pubRes = await adminAgent.post('/api/results/publish').send();
    assert.equal(pubRes.status, 200);
    const pubEvt = await resultsPublishedPromise;
    // P001 never invested -> excluded! P002 ranked #1 with 550 balance and 600 invested
    assert.equal(pubEvt.topTen.length, 1);
    assert.equal(pubEvt.topTen[0].participantId, 'P002');
    assert.equal(pubEvt.topTen[0].remainingBalance, 550);

    // Reconnection recovery check: client reconnects and fetches authoritative state via REST
    p2Socket.disconnect();
    p2Socket.connect();
    await waitForEvent(p2Socket, 'connect');
    const dashAfterReconnect = await p2Agent.get('/api/participants/me/dashboard');
    assert.equal(dashAfterReconnect.status, 200);
    assert.equal(dashAfterReconnect.body.data.wallet.currentBalance, 550);
  } finally {
    if (adminSocket) adminSocket.disconnect();
    if (p2Socket) p2Socket.disconnect();
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
  }
});
