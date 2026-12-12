'use strict';

const bcrypt = require('bcryptjs');
const { env } = require('../config/env');
const { ROLES, ACCOUNT_STATUS, GAME_RULES, TRANSACTION_TYPES } = require('../config/constants');
const { withTransaction, closePool } = require('./pool');

const BCRYPT_ROUNDS = 12;

function validateAdminEnvConfig() {
  if (env.admins.length !== GAME_RULES.MAX_ADMINS) {
    throw new Error('Exactly two fixed administrator accounts must be configured.');
  }

  const emails = new Set();
  env.admins.forEach((admin, idx) => {
    const num = idx + 1;
    if (!admin.email || !admin.email.includes('@')) {
      throw new Error(`ADMIN${num}_EMAIL is missing or invalid in .env`);
    }
    if (!admin.password || admin.password.length < 8 || admin.password.includes('ChangeMe')) {
      throw new Error(
        `ADMIN${num}_PASSWORD in .env must be set to a secure password (at least 8 characters, not the placeholder).`
      );
    }
    if (emails.has(admin.email)) {
      throw new Error('ADMIN1_EMAIL and ADMIN2_EMAIL must be distinct email addresses.');
    }
    emails.add(admin.email);
  });
}

async function provisionFixedAdmins() {
  validateAdminEnvConfig();

  await withTransaction(async (client) => {
    const { rows: existingAdmins } = await client.query(
      'SELECT id, email FROM users WHERE role = $1 ORDER BY id ASC',
      [ROLES.ADMIN]
    );

    if (existingAdmins.length > GAME_RULES.MAX_ADMINS) {
      throw new Error('Database contains more than 2 administrators. Manual cleanup required.');
    }

    for (let i = 0; i < env.admins.length; i += 1) {
      const cfg = env.admins[i];
      const passwordHash = await bcrypt.hash(cfg.password, BCRYPT_ROUNDS);
      const existingByEmail = existingAdmins.find((a) => a.email === cfg.email);
      const slotAdmin = existingAdmins[i];

      if (existingByEmail) {
        await client.query(
          `UPDATE users
           SET full_name = $1, password_hash = $2, account_status = $3, updated_at = NOW()
           WHERE id = $4`,
          [cfg.name, passwordHash, ACCOUNT_STATUS.ACTIVE, existingByEmail.id]
        );
        console.log(`[seed] Updated fixed administrator: ${cfg.email}`);
      } else if (slotAdmin) {
        await client.query(
          `UPDATE users
           SET email = $1, full_name = $2, password_hash = $3, account_status = $4, updated_at = NOW()
           WHERE id = $5`,
          [cfg.email, cfg.name, passwordHash, ACCOUNT_STATUS.ACTIVE, slotAdmin.id]
        );
        console.log(`[seed] Re-provisioned fixed administrator slot ${i + 1}: ${cfg.email}`);
      } else {
        await client.query(
          `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
           VALUES (NULL, $1, $2, $3, $4, $5)`,
          [cfg.name, cfg.email, passwordHash, ROLES.ADMIN, ACCOUNT_STATUS.ACTIVE]
        );
        console.log(`[seed] Created fixed administrator: ${cfg.email}`);
      }
    }
  });
}

async function seedDemoEventData() {
  const demoTeams = [
    { pid: 'T01', name: 'Prime Movers', email: 't01@team.local', m1: '24K41A0501', m2: '24K41A0502' },
    { pid: 'T02', name: 'Euler’s Angels', email: 't02@team.local', m1: '24K41A0503', m2: '24K41A0504' },
    { pid: 'T03', name: 'Fibonacci Five', email: 't03@team.local', m1: '24K41A0505', m2: '24K41A0506' },
    { pid: 'T04', name: 'Pi Squad', email: 't04@team.local', m1: '24K41A0507', m2: '24K41A0508' },
    { pid: 'T05', name: 'Golden Ratio', email: 't05@team.local', m1: '24K41A0509', m2: '24K41A0510' },
    { pid: 'T06', name: 'Infinity Loop', email: 't06@team.local', m1: '24K41A0511', m2: '24K41A0512' }
  ];

  const demoPasswordHash = await bcrypt.hash('DemoPass123!', 10);

  await withTransaction(async (client) => {
    for (const t of demoTeams) {
      const { rows } = await client.query(
        `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status, member1_jntu, member2_jntu)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (participant_id) DO UPDATE
           SET full_name = EXCLUDED.full_name,
               member1_jntu = EXCLUDED.member1_jntu,
               member2_jntu = EXCLUDED.member2_jntu
         RETURNING id`,
        [t.pid, t.name, t.email, demoPasswordHash, ROLES.PARTICIPANT, ACCOUNT_STATUS.ACTIVE, t.m1, t.m2]
      );
      const userId = rows[0].id;

      await client.query(
        `INSERT INTO participant_profiles (user_id, registration_source, approved_at)
         VALUES ($1, 'ADMIN', NOW())
         ON CONFLICT (user_id) DO NOTHING`,
        [userId]
      );

      const { rows: walletRows } = await client.query(
        `INSERT INTO wallets (user_id, initial_balance, current_balance)
         VALUES ($1, $2, $2)
         ON CONFLICT (user_id) DO NOTHING
         RETURNING id`,
        [userId, GAME_RULES.STARTING_COINS]
      );

      if (walletRows.length > 0) {
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
           VALUES ($1, $2, $3, 0, $3, 'REGISTRATION', $4, 'Starting virtual coins')`,
          [walletRows[0].id, TRANSACTION_TYPES.INITIAL_GRANT, GAME_RULES.STARTING_COINS, userId]
        );
      }
    }
  });

  console.log('[seed] Demo Math Club teams seeded (T01-T06).');
}

if (require.main === module) {
  const includeDemo = process.argv.includes('--with-demo');
  provisionFixedAdmins()
    .then(async () => {
      if (includeDemo) {
        await seedDemoEventData();
      }
      console.log('[seed] Database provisioning complete.');
      await closePool();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[seed] Provisioning failed:', err.message);
      await closePool();
      process.exit(1);
    });
}

module.exports = { provisionFixedAdmins, seedDemoEventData };
