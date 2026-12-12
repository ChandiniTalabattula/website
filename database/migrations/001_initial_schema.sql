-- =============================================================================
-- Migration 001: Initial Relational Schema for Virtual Investment Game
-- Engine: PostgreSQL 14+
-- =============================================================================

BEGIN;

-- 1. Versioned Migration Tracking
CREATE TABLE IF NOT EXISTS schema_migrations (
  id SERIAL PRIMARY KEY,
  filename VARCHAR(255) NOT NULL UNIQUE,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users (Participants + Exactly Two Fixed Administrators)
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  participant_id VARCHAR(32) UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(180) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('PARTICIPANT', 'ADMIN')),
  account_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (account_status IN ('PENDING', 'ACTIVE', 'DEACTIVATED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_participant_id_by_role CHECK (
    (role = 'PARTICIPANT' AND participant_id IS NOT NULL AND LENGTH(TRIM(participant_id)) >= 2)
    OR
    (role = 'ADMIN' AND participant_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, account_status);
CREATE INDEX IF NOT EXISTS idx_users_full_name ON users (LOWER(full_name));

-- Enforce strictly at most 2 fixed administrator accounts in PostgreSQL
CREATE OR REPLACE FUNCTION enforce_max_two_admins()
RETURNS TRIGGER AS $$
DECLARE
  admin_count INTEGER;
BEGIN
  IF NEW.role = 'ADMIN' THEN
    IF TG_OP = 'INSERT' THEN
      SELECT COUNT(*) INTO admin_count FROM users WHERE role = 'ADMIN';
      IF admin_count >= 2 THEN
        RAISE EXCEPTION 'Maximum of 2 administrator accounts is allowed for this event';
      END IF;
    ELSIF TG_OP = 'UPDATE' AND OLD.role <> 'ADMIN' THEN
      SELECT COUNT(*) INTO admin_count FROM users WHERE role = 'ADMIN';
      IF admin_count >= 2 THEN
        RAISE EXCEPTION 'Maximum of 2 administrator accounts is allowed for this event';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_max_two_admins ON users;
CREATE TRIGGER trg_enforce_max_two_admins
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION enforce_max_two_admins();

-- 3. Participant Profiles (Additional registration metadata & approval tracking)
CREATE TABLE IF NOT EXISTS participant_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  department VARCHAR(120) NOT NULL DEFAULT '',
  college_roll_no VARCHAR(60) NOT NULL DEFAULT '',
  phone VARCHAR(30) NOT NULL DEFAULT '',
  registration_source VARCHAR(20) NOT NULL DEFAULT 'SELF'
    CHECK (registration_source IN ('SELF', 'ADMIN')),
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Wallets (Authoritative server-side virtual coin balance; negative balance impossible)
CREATE TABLE IF NOT EXISTS wallets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  initial_balance INTEGER NOT NULL DEFAULT 0 CHECK (initial_balance >= 0),
  current_balance INTEGER NOT NULL DEFAULT 0 CHECK (current_balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Presentations (Sequential pitch queue; at most one active at a time)
CREATE TABLE IF NOT EXISTS presentations (
  id SERIAL PRIMARY KEY,
  presenter_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  presentation_order INTEGER NOT NULL UNIQUE CHECK (presentation_order > 0),
  duration_seconds INTEGER NOT NULL DEFAULT 180 CHECK (duration_seconds >= 10),
  understanding_period_seconds INTEGER NOT NULL DEFAULT 30 CHECK (understanding_period_seconds >= 0),
  status VARCHAR(30) NOT NULL DEFAULT 'WAITING'
    CHECK (status IN ('WAITING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED', 'COMPLETED')),
  paused_from_status VARCHAR(30)
    CHECK (paused_from_status IS NULL OR paused_from_status IN ('ACTIVE', 'UNDERSTANDING')),
  remaining_seconds_when_paused INTEGER CHECK (remaining_seconds_when_paused IS NULL OR remaining_seconds_when_paused >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_presentations_order ON presentations (presentation_order);
CREATE INDEX IF NOT EXISTS idx_presentations_status ON presentations (status);

-- Partial unique index ensures only ONE presentation can ever be active/paused/closing at once
CREATE UNIQUE INDEX IF NOT EXISTS idx_single_active_presentation
  ON presentations ((1))
  WHERE status IN ('ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED');

-- 6. Presentation Sessions (Authoritative server-side timer deadlines)
CREATE TABLE IF NOT EXISTS presentation_sessions (
  id SERIAL PRIMARY KEY,
  presentation_id INTEGER NOT NULL UNIQUE REFERENCES presentations(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ,
  understanding_started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  deadline TIMESTAMPTZ,
  status VARCHAR(30) NOT NULL
    CHECK (status IN ('WAITING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED', 'COMPLETED')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Event Settings (Singleton row for explicit workflow rules and global state)
CREATE TABLE IF NOT EXISTS event_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  event_title VARCHAR(200) NOT NULL DEFAULT 'Annual Innovation Pitch & Virtual Investment Showcase',
  event_description TEXT NOT NULL DEFAULT 'Evaluate live student startup pitches and invest virtual coins during authorized presentation windows.',
  event_status VARCHAR(20) NOT NULL DEFAULT 'UPCOMING'
    CHECK (event_status IN ('UPCOMING', 'LIVE', 'COMPLETED')),
  starting_coins INTEGER NOT NULL DEFAULT 1000 CHECK (starting_coins = 1000),
  min_investment INTEGER NOT NULL DEFAULT 100 CHECK (min_investment = 100),
  default_duration_seconds INTEGER NOT NULL DEFAULT 180 CHECK (default_duration_seconds >= 10),
  default_understanding_seconds INTEGER NOT NULL DEFAULT 30 CHECK (default_understanding_seconds >= 0),
  invest_open_during_active BOOLEAN NOT NULL DEFAULT TRUE,
  invest_open_during_understanding BOOLEAN NOT NULL DEFAULT TRUE,
  auto_approve_registration BOOLEAN NOT NULL DEFAULT FALSE,
  active_presentation_id INTEGER REFERENCES presentations(id) ON DELETE SET NULL,
  final_results_published BOOLEAN NOT NULL DEFAULT FALSE,
  final_results_published_at TIMESTAMPTZ,
  final_results_published_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO event_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 8. Investments (Immutable confirmed bids; strict uniqueness & self-investment checks)
CREATE TABLE IF NOT EXISTS investments (
  id SERIAL PRIMARY KEY,
  participant_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  presentation_id INTEGER NOT NULL REFERENCES presentations(id) ON DELETE RESTRICT,
  presenter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount INTEGER NOT NULL CHECK (amount >= 100),
  status VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED'
    CHECK (status IN ('CONFIRMED', 'SETTLED')),
  reward_amount INTEGER NOT NULL DEFAULT 0 CHECK (reward_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_no_self_investment CHECK (participant_id <> presenter_id),
  CONSTRAINT uq_investment_participant_presentation UNIQUE (participant_id, presentation_id),
  CONSTRAINT uq_investment_participant_presenter UNIQUE (participant_id, presenter_id)
);

CREATE INDEX IF NOT EXISTS idx_investments_presentation ON investments (presentation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_investments_participant ON investments (participant_id, created_at DESC);

-- 9. Wallet Transactions (Immutable financial ledger)
CREATE TABLE IF NOT EXISTS wallet_transactions (
  id SERIAL PRIMARY KEY,
  wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  transaction_type VARCHAR(30) NOT NULL
    CHECK (transaction_type IN ('INITIAL_GRANT', 'INVESTMENT_DEBIT', 'PRESENTER_REWARD', 'INVESTOR_REWARD', 'ADMIN_ADJUSTMENT')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  balance_before INTEGER NOT NULL CHECK (balance_before >= 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_type VARCHAR(30) NOT NULL DEFAULT '',
  reference_id INTEGER,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet ON wallet_transactions (wallet_id, created_at DESC);

-- 10. Presentation Distributions (75% Presenter / 25% Investor Pool settlement record)
CREATE TABLE IF NOT EXISTS presentation_distributions (
  id SERIAL PRIMARY KEY,
  presentation_id INTEGER NOT NULL UNIQUE REFERENCES presentations(id) ON DELETE RESTRICT,
  presenter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  total_invested INTEGER NOT NULL CHECK (total_invested >= 0),
  presenter_share INTEGER NOT NULL CHECK (presenter_share >= 0),
  investor_pool INTEGER NOT NULL CHECK (investor_pool >= 0),
  investor_pool_distributed INTEGER NOT NULL CHECK (investor_pool_distributed >= 0),
  unallocated_dust INTEGER NOT NULL DEFAULT 0 CHECK (unallocated_dust >= 0),
  settled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Published Final Results (Immutable Top 10 competition ranking snapshot)
CREATE TABLE IF NOT EXISTS results (
  id SERIAL PRIMARY KEY,
  rank INTEGER NOT NULL CHECK (rank >= 1 AND rank <= 10),
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  participant_id VARCHAR(32) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  remaining_balance INTEGER NOT NULL CHECK (remaining_balance >= 0),
  total_invested INTEGER NOT NULL CHECK (total_invested > 0),
  investment_count INTEGER NOT NULL CHECK (investment_count > 0),
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_results_rank ON results (rank ASC);

-- 12. Audit Logs (Records all privileged administrator actions)
CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  administrator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(64) NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);

COMMIT;
