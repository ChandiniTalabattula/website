-- =============================================================================
-- Migration 002: Math Club Team JNTU Sign-In, Auction Phases & Settings Support
-- =============================================================================

BEGIN;

-- 1. Team JNTU member columns on users
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS member1_jntu VARCHAR(20),
  ADD COLUMN IF NOT EXISTS member2_jntu VARCHAR(20);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_distinct_team_jntu'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_distinct_team_jntu
      CHECK (member1_jntu IS NULL OR member2_jntu IS NULL OR UPPER(member1_jntu) <> UPPER(member2_jntu));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_team_name_unique
  ON users (LOWER(full_name))
  WHERE role = 'PARTICIPANT';

CREATE OR REPLACE FUNCTION enforce_unique_team_jntu()
RETURNS TRIGGER AS $$
DECLARE
  conflict_count INTEGER;
BEGIN
  IF NEW.role = 'PARTICIPANT' AND (NEW.member1_jntu IS NOT NULL OR NEW.member2_jntu IS NOT NULL) THEN
    SELECT COUNT(*) INTO conflict_count
    FROM users
    WHERE role = 'PARTICIPANT'
      AND id <> COALESCE(NEW.id, -1)
      AND (
        (NEW.member1_jntu IS NOT NULL AND (UPPER(member1_jntu) = UPPER(NEW.member1_jntu) OR UPPER(member2_jntu) = UPPER(NEW.member1_jntu)))
        OR
        (NEW.member2_jntu IS NOT NULL AND (UPPER(member1_jntu) = UPPER(NEW.member2_jntu) OR UPPER(member2_jntu) = UPPER(NEW.member2_jntu)))
      );
    IF conflict_count > 0 THEN
      RAISE EXCEPTION 'One or both JNTU numbers are already registered with another team';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_unique_team_jntu ON users;
CREATE TRIGGER trg_enforce_unique_team_jntu
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION enforce_unique_team_jntu();

-- 2. Extend presentations & presentation_sessions for PRESENTING phase
ALTER TABLE presentations DROP CONSTRAINT IF EXISTS presentations_status_check;
ALTER TABLE presentations
  ADD CONSTRAINT presentations_status_check
  CHECK (status IN ('WAITING', 'PRESENTING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED', 'COMPLETED'));

ALTER TABLE presentation_sessions DROP CONSTRAINT IF EXISTS presentation_sessions_status_check;
ALTER TABLE presentation_sessions
  ADD CONSTRAINT presentation_sessions_status_check
  CHECK (status IN ('WAITING', 'PRESENTING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED', 'COMPLETED'));

DROP INDEX IF EXISTS idx_single_active_presentation;
CREATE UNIQUE INDEX idx_single_active_presentation
  ON presentations ((1))
  WHERE status IN ('PRESENTING', 'ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED');

-- 3. Extend event_settings for Math Club live auction configuration
ALTER TABLE event_settings DROP CONSTRAINT IF EXISTS event_settings_starting_coins_check;
ALTER TABLE event_settings DROP CONSTRAINT IF EXISTS event_settings_min_investment_check;

ALTER TABLE event_settings
  ADD COLUMN IF NOT EXISTS min_teams_to_back INTEGER NOT NULL DEFAULT 4 CHECK (min_teams_to_back >= 0),
  ADD COLUMN IF NOT EXISTS registration_open BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_leaderboard BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE event_settings
  ADD CONSTRAINT event_settings_starting_coins_check CHECK (starting_coins >= 0),
  ADD CONSTRAINT event_settings_min_investment_check CHECK (min_investment >= 1);

UPDATE event_settings
SET event_title = 'Math Club Investment Challenge',
    event_description = '75% + 25% = 100% · Just for fun · virtual coins · no cash value',
    default_duration_seconds = 60,
    default_understanding_seconds = 0,
    auto_approve_registration = TRUE,
    min_teams_to_back = 4,
    registration_open = TRUE,
    show_leaderboard = TRUE
WHERE id = 1;

-- 4. Allow configurable minimum investment >= 1 in DB while service enforces event_settings.min_investment
ALTER TABLE investments DROP CONSTRAINT IF EXISTS investments_amount_check;
ALTER TABLE investments
  ADD CONSTRAINT investments_amount_check CHECK (amount >= 1);

COMMIT;
