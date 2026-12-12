'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { ROLES, ACCOUNT_STATUS, GAME_RULES, TRANSACTION_TYPES } = require('../config/constants');
const { getPool, withTransaction } = require('../database/pool');
const AppError = require('../utils/AppError');

function getBcryptRounds() {
  return env.isTest ? 4 : 10;
}

function signAuthToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      participantId: user.participantId || null
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

function verifyAuthToken(token) {
  return jwt.verify(token, env.jwtSecret);
}

async function getSafeUserById(userId, clientOrPool = getPool()) {
  const { rows } = await clientOrPool.query(
    `SELECT
       u.id,
       u.participant_id AS "participantId",
       u.full_name AS "fullName",
       u.email,
       u.role,
       u.account_status AS "accountStatus",
       u.created_at AS "createdAt",
       w.initial_balance AS "initialBalance",
       w.current_balance AS "currentBalance",
       pp.department,
       pp.college_roll_no AS "collegeRollNo",
       pp.registration_source AS "registrationSource"
     FROM users u
     LEFT JOIN wallets w ON w.user_id = u.id
     LEFT JOIN participant_profiles pp ON pp.user_id = u.id
     WHERE u.id = $1`,
    [userId]
  );
  return rows[0] || null;
}

async function registerParticipant(input) {
  const passwordHash = await bcrypt.hash(input.password, getBcryptRounds());

  try {
    return await withTransaction(async (client) => {
      const { rows: dupRows } = await client.query(
        `SELECT id, participant_id, email
         FROM users
         WHERE UPPER(participant_id) = UPPER($1) OR LOWER(email) = LOWER($2)
         LIMIT 1`,
        [input.participantId, input.email]
      );

      if (dupRows.length > 0) {
        const dup = dupRows[0];
        if (dup.participant_id && dup.participant_id.toUpperCase() === input.participantId) {
          throw new AppError('This Participant ID is already registered.', 409, 'DUPLICATE_PARTICIPANT_ID');
        }
        throw new AppError('This email address is already registered.', 409, 'DUPLICATE_EMAIL');
      }

      const { rows: settingsRows } = await client.query(
        'SELECT auto_approve_registration FROM event_settings WHERE id = 1'
      );
      const autoApprove = Boolean(settingsRows[0]?.auto_approve_registration);
      const accountStatus = autoApprove ? ACCOUNT_STATUS.ACTIVE : ACCOUNT_STATUS.PENDING;
      const initialCoins = autoApprove ? GAME_RULES.STARTING_COINS : 0;

      const { rows: userRows } = await client.query(
        `INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [input.participantId, input.fullName, input.email, passwordHash, ROLES.PARTICIPANT, accountStatus]
      );
      const userId = userRows[0].id;

      await client.query(
        `INSERT INTO participant_profiles (user_id, department, college_roll_no, phone, registration_source, approved_at)
         VALUES ($1, $2, $3, $4, 'SELF', $5)`,
        [userId, input.department, input.collegeRollNo, input.phone, autoApprove ? new Date() : null]
      );

      const { rows: walletRows } = await client.query(
        `INSERT INTO wallets (user_id, initial_balance, current_balance)
         VALUES ($1, $2, $2)
         RETURNING id`,
        [userId, initialCoins]
      );

      if (autoApprove) {
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description)
           VALUES ($1, $2, $3, 0, $3, 'REGISTRATION', $4, 'Initial starting virtual coins')`,
          [walletRows[0].id, TRANSACTION_TYPES.INITIAL_GRANT, GAME_RULES.STARTING_COINS, userId]
        );
      }

      const safeUser = await getSafeUserById(userId, client);
      const token = autoApprove ? signAuthToken(safeUser) : null;

      return {
        user: safeUser,
        pendingApproval: !autoApprove,
        token
      };
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError('Participant ID or email is already registered.', 409, 'DUPLICATE_ACCOUNT');
    }
    throw err;
  }
}

async function loginParticipant({ identifier, password }) {
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT id, participant_id AS "participantId", full_name AS "fullName", email,
            password_hash AS "passwordHash", role, account_status AS "accountStatus"
     FROM users
     WHERE role = $1
       AND (UPPER(participant_id) = UPPER($2) OR LOWER(email) = LOWER($2))
     LIMIT 1`,
    [ROLES.PARTICIPANT, identifier]
  );

  const user = rows[0];
  if (!user) {
    throw new AppError('Invalid Participant ID/email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const passwordMatch = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatch) {
    throw new AppError('Invalid Participant ID/email or password.', 401, 'INVALID_CREDENTIALS');
  }

  if (user.accountStatus === ACCOUNT_STATUS.PENDING) {
    throw new AppError(
      'Your registration is awaiting administrator approval. You will receive 1,000 coins once activated.',
      403,
      'ACCOUNT_PENDING'
    );
  }
  if (user.accountStatus === ACCOUNT_STATUS.DEACTIVATED) {
    throw new AppError(
      'Your account has been deactivated by an event administrator.',
      403,
      'ACCOUNT_DEACTIVATED'
    );
  }

  const safeUser = await getSafeUserById(user.id, pool);
  const token = signAuthToken(safeUser);
  return { user: safeUser, token };
}

async function loginAdmin({ email, password }) {
  const pool = getPool();
  let matchedAdmin = null;

  if (email) {
    const { rows } = await pool.query(
      `SELECT id, participant_id AS "participantId", full_name AS "fullName", email,
              password_hash AS "passwordHash", role, account_status AS "accountStatus"
       FROM users
       WHERE role = $1 AND LOWER(email) = LOWER($2)
       LIMIT 1`,
      [ROLES.ADMIN, email]
    );
    const admin = rows[0];
    if (!admin || !(await bcrypt.compare(password, admin.passwordHash))) {
      throw new AppError('Invalid administrator email or password.', 401, 'INVALID_CREDENTIALS');
    }
    matchedAdmin = admin;
  } else {
    const { rows } = await pool.query(
      `SELECT id, participant_id AS "participantId", full_name AS "fullName", email,
              password_hash AS "passwordHash", role, account_status AS "accountStatus"
       FROM users
       WHERE role = $1 AND account_status = $2
       ORDER BY id ASC
       LIMIT 2`,
      [ROLES.ADMIN, ACCOUNT_STATUS.ACTIVE]
    );
    for (const candidate of rows) {
      if (await bcrypt.compare(password, candidate.passwordHash)) {
        matchedAdmin = candidate;
        break;
      }
    }
    if (!matchedAdmin) {
      throw new AppError('Wrong password.', 401, 'INVALID_CREDENTIALS');
    }
  }

  if (matchedAdmin.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
    throw new AppError('Administrator account is not active.', 403, 'ACCOUNT_INACTIVE');
  }

  const safeAdmin = await getSafeUserById(matchedAdmin.id, pool);
  const token = signAuthToken(safeAdmin);
  return { user: safeAdmin, token };
}

module.exports = {
  signAuthToken,
  verifyAuthToken,
  getSafeUserById,
  registerParticipant,
  loginParticipant,
  loginAdmin
};
