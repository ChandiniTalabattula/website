'use strict';

/**
 * Multi-Investor Concurrency & Privacy Verification Suite.
 * Verifies that 99 different participants can concurrently invest in the same
 * active presentation without global single-investor locking, negative balances,
 * self-investment, duplicate per-user bids, post-close bids, or private leakage.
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
const { signAuthToken } = require('../src/services/authService');
const { env } = require('../src/config/env');

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out waiting for socket event: ${eventName}`)), timeoutMs);
    socket.once(eventName, (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });
}

test('99 participants can concurrently invest in the same presentation (portal + Math Club flows)', async () => {
  const memPool = createInMemoryPgPool();
  setPoolForTests(memPool);

  const adminHash = await bcrypt.hash('AdminPass!23', 4);
  const { rows: adminRows } = await getPool().query(
    `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [null, 'Lead Admin', 'admin1@test.local', adminHash, 'ADMIN', 'ACTIVE']
  );
  const adminId = adminRows[0].id;
  const adminCookie = `${env.cookieName}=${encodeURIComponent(
    signAuthToken({ id: adminId, role: 'ADMIN', participantId: null })
  )}`;

  // Seed 100 ACTIVE participants directly in test pool (P001 = presenter, P002..P100 = 99 investors)
  const participantHash = await bcrypt.hash('TeamPass123!', 4);
  const participants = [];
  for (let i = 1; i <= 100; i += 1) {
    const code = `P${String(i).padStart(3, '0')}`;
    const { rows: uRows } = await getPool().query(
      `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [code, `Team ${code}`, `${code.toLowerCase()}@college.edu`, participantHash, 'PARTICIPANT', 'ACTIVE']
    );
    const uid = uRows[0].id;
    await getPool().query(
      `INSERT INTO participant_profiles (user_id, department, college_roll_no, phone, registration_source, approved_by, approved_at)
       VALUES ($1, $2, $3, $4, 'ADMIN', $5, NOW())`,
      [uid, 'MATH', `24K41A${String(i).padStart(4, '0')}`, '', adminId]
    );
    await getPool().query(
      `INSERT INTO wallets (user_id, initial_balance, current_balance)
       VALUES ($1, $2, $2)`,
      [uid, 1000]
    );
    const token = signAuthToken({ id: uid, role: 'PARTICIPANT', participantId: code });
    participants.push({
      id: uid,
      code,
      cookie: `${env.cookieName}=${encodeURIComponent(token)}`
    });
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer);
  app.set('io', io);

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  let adminSocket;
  let investorCSocket;

  try {
    adminSocket = ioClient(baseUrl, { extraHeaders: { cookie: adminCookie }, transports: ['websocket'] });
    investorCSocket = ioClient(baseUrl, {
      extraHeaders: { cookie: participants[2].cookie }, // P003
      transports: ['websocket']
    });
    await Promise.all([waitForEvent(adminSocket, 'connect'), waitForEvent(investorCSocket, 'connect')]);

    // Track whether P003 ever receives private wallet events meant for P002
    let p3LeakedPrivateWallet = false;
    investorCSocket.on('wallet:updated', () => {
      p3LeakedPrivateWallet = true;
    });
    investorCSocket.on('investment:confirmed', () => {
      p3LeakedPrivateWallet = true;
    });

    // Create & start presentation #1 for P001, plus #2 for P002
    const pres1Res = await request(httpServer)
      .post('/api/presentations')
      .set('Cookie', adminCookie)
      .send({
        presenterId: participants[0].id,
        title: 'Multi-Investor Presentation 1',
        description: 'Testing 99 concurrent investors',
        presentationOrder: 1,
        durationSeconds: 180,
        understandingPeriodSeconds: 30
      });
    assert.equal(pres1Res.status, 201);
    const pres1Id = pres1Res.body.data.presentation.id;

    const pres2Res = await request(httpServer)
      .post('/api/presentations')
      .set('Cookie', adminCookie)
      .send({
        presenterId: participants[1].id,
        title: 'Concurrency Presentation 2',
        description: 'Testing double-spend guard + Math Club invest',
        presentationOrder: 2,
        durationSeconds: 180,
        understandingPeriodSeconds: 0
      });
    assert.equal(pres2Res.status, 201);
    const pres2Id = pres2Res.body.data.presentation.id;

    const startRes = await request(httpServer)
      .post(`/api/presentations/${pres1Id}/start`)
      .set('Cookie', adminCookie)
      .send();
    assert.equal(startRes.status, 200);

    // 1. Presenter P001 cannot invest in own presentation
    const selfRes = await request(httpServer)
      .post('/api/investments')
      .set('Cookie', participants[0].cookie)
      .send({ presentationId: pres1Id, amount: 100, confirmed: true });
    assert.equal(selfRes.status, 403);

    // 2. Minimum & whole-number validation enforced
    const belowMin = await request(httpServer)
      .post('/api/investments')
      .set('Cookie', participants[1].cookie)
      .send({ presentationId: pres1Id, amount: 99, confirmed: true });
    assert.equal(belowMin.status, 400);

    const fractional = await request(httpServer)
      .post('/api/investments')
      .set('Cookie', participants[1].cookie)
      .send({ presentationId: pres1Id, amount: 150.5, confirmed: true });
    assert.equal(fractional.status, 400);

    // 3. First investor P002 invests 150 -> P003 still sees active investment eligibility and aggregate pool only
    const adminInvCreatedPromise = waitForEvent(adminSocket, 'investment:created');
    const p3PoolUpdatedPromise = waitForEvent(investorCSocket, 'presentation:poolUpdated');

    const p2Invest = await request(httpServer)
      .post('/api/investments')
      .set('Cookie', participants[1].cookie)
      .send({ presentationId: pres1Id, amount: 150, confirmed: true });
    assert.equal(p2Invest.status, 201);
    assert.equal(p2Invest.body.data.wallet.currentBalance, 850);

    const [adminFeed, p3PoolEvt] = await Promise.all([adminInvCreatedPromise, p3PoolUpdatedPromise]);
    assert.equal(adminFeed.investment.investorParticipantId, 'P002');
    assert.equal(adminFeed.presentationPool.totalInvested, 150);
    assert.equal(p3PoolEvt.totalInvested, 150);
    assert.equal(p3PoolEvt.investorCount, 1);
    assert.equal(p3PoolEvt.investorUserId, undefined);
    assert.equal(p3LeakedPrivateWallet, false);

    // Verify P003 dashboard still shows open investment eligibility
    const p3Dash = await request(httpServer)
      .get('/api/participants/me/dashboard')
      .set('Cookie', participants[2].cookie);
    assert.equal(p3Dash.status, 200);
    assert.equal(p3Dash.body.data.alreadyInvestedInCurrent, null);
    assert.equal(p3Dash.body.data.event.currentPresentation.investmentOpen, true);

    // 4. All remaining 98 participants (P003..P100) invest CONCURRENTLY in the same presentation
    const batchResults = await Promise.all(
      participants.slice(2).map((p, idx) =>
        request(httpServer)
          .post('/api/investments')
          .set('Cookie', p.cookie)
          .send({ presentationId: pres1Id, amount: 100 + (idx % 3) * 50, confirmed: true })
      )
    );
    for (const r of batchResults) {
      assert.equal(r.status, 201, `Expected 201 for concurrent investor, got ${r.status}: ${JSON.stringify(r.body)}`);
    }

    const adminListRes = await request(httpServer)
      .get(`/api/investments/admin?presentationId=${pres1Id}`)
      .set('Cookie', adminCookie);
    assert.equal(adminListRes.status, 200);
    assert.equal(adminListRes.body.data.investments.length, 99);

    // 5. Same participant cannot invest twice in the same presentation
    const dupP2 = await request(httpServer)
      .post('/api/investments')
      .set('Cookie', participants[1].cookie)
      .send({ presentationId: pres1Id, amount: 100, confirmed: true });
    assert.equal(dupP2.status, 409);

    // 6. Investments rejected once presentation closes
    const endRes = await request(httpServer)
      .post(`/api/presentations/${pres1Id}/end`)
      .set('Cookie', adminCookie)
      .send();
    assert.equal(endRes.status, 200);

    const completeRes = await request(httpServer)
      .post(`/api/presentations/${pres1Id}/complete`)
      .set('Cookie', adminCookie)
      .send();
    assert.equal(completeRes.status, 200);

    // Start presentation #2 (P002 presenting) to test concurrent double-spend protection + Math Club /api/game/invest
    assert.equal(
      (await request(httpServer).post(`/api/presentations/${pres2Id}/start`).set('Cookie', adminCookie).send()).status,
      200
    );

    // 7. Concurrent requests from SAME participant (P003) cannot cause negative wallet balance
    const p3Before = memPool.state.wallets.find((w) => w.user_id === participants[2].id).current_balance;
    assert.ok(p3Before >= 0);

    const raceSameUser = await Promise.all([
      request(httpServer).post('/api/investments').set('Cookie', participants[2].cookie).send({ presentationId: pres2Id, amount: 200, confirmed: true }),
      request(httpServer).post('/api/investments').set('Cookie', participants[2].cookie).send({ presentationId: pres2Id, amount: 200, confirmed: true }),
      request(httpServer).post('/api/investments').set('Cookie', participants[2].cookie).send({ presentationId: pres2Id, amount: 200, confirmed: true })
    ]);
    assert.equal(raceSameUser.filter((r) => r.status === 201).length, 1);
    assert.equal(raceSameUser.filter((r) => r.status === 409).length, 2);

    const p3After = memPool.state.wallets.find((w) => w.user_id === participants[2].id).current_balance;
    assert.equal(p3After, p3Before - 200);
    assert.ok(p3After >= 0);

    // 8. Concurrent different participants via Math Club /api/game/invest endpoint + aggregate Socket.IO broadcast
    const gamePoolPromise = waitForEvent(investorCSocket, 'game:poolUpdated');
    const [g4, g5, g6] = await Promise.all([
      request(httpServer).post('/api/game/invest').set('Cookie', participants[3].cookie).send({ amount: 150 }),
      request(httpServer).post('/api/game/invest').set('Cookie', participants[4].cookie).send({ amount: 200 }),
      request(httpServer).post('/api/game/invest').set('Cookie', participants[5].cookie).send({ amount: 250 })
    ]);
    assert.equal(g4.status, 201);
    assert.equal(g5.status, 201);
    assert.equal(g6.status, 201);

    const gamePoolEvt = await gamePoolPromise;
    assert.equal(gamePoolEvt.presentationId, pres2Id);
    assert.ok(gamePoolEvt.investorCount >= 1);

    // End pres2 -> subsequent investments must be rejected
    assert.equal(
      (await request(httpServer).post(`/api/presentations/${pres2Id}/end`).set('Cookie', adminCookie).send()).status,
      200
    );
    const closedInvest = await request(httpServer)
      .post('/api/investments')
      .set('Cookie', participants[6].cookie)
      .send({ presentationId: pres2Id, amount: 100, confirmed: true });
    assert.equal(closedInvest.status, 409);

    const closedGameInvest = await request(httpServer)
      .post('/api/game/invest')
      .set('Cookie', participants[7].cookie)
      .send({ amount: 100 });
    assert.equal(closedGameInvest.status, 409);
  } finally {
    if (adminSocket) adminSocket.disconnect();
    if (investorCSocket) investorCSocket.disconnect();
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
  }
});
