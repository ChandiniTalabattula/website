-- =============================================================================
-- Migration 003: Guarantee Multi-Investor Support Per Presentation
-- Ensures UNIQUE (participant_id, presentation_id) is enforced and removes any
-- accidental single-column uniqueness constraint/index on presentation_id alone.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  pres_attnum SMALLINT;
  rec RECORD;
BEGIN
  SELECT attnum INTO pres_attnum
  FROM pg_attribute
  WHERE attrelid = 'investments'::regclass
    AND attname = 'presentation_id'
    AND NOT attisdropped;

  IF pres_attnum IS NOT NULL THEN
    -- Drop any single-column UNIQUE constraint on investments(presentation_id)
    FOR rec IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'investments'::regclass
        AND contype = 'u'
        AND conkey = ARRAY[pres_attnum]
    LOOP
      EXECUTE format('ALTER TABLE investments DROP CONSTRAINT %I', rec.conname);
      RAISE NOTICE 'Dropped erroneous single-column unique constraint on investments(presentation_id): %', rec.conname;
    END LOOP;

    -- Drop any standalone single-column UNIQUE index on investments(presentation_id)
    FOR rec IN
      SELECT c.relname AS idx_name
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      WHERE i.indrelid = 'investments'::regclass
        AND i.indisunique = TRUE
        AND (i.indkey::smallint[]) = ARRAY[pres_attnum]
        AND NOT EXISTS (SELECT 1 FROM pg_constraint pc WHERE pc.conindid = i.indexrelid)
    LOOP
      EXECUTE format('DROP INDEX IF EXISTS %I', rec.idx_name);
      RAISE NOTICE 'Dropped erroneous single-column unique index on investments(presentation_id): %', rec.idx_name;
    END LOOP;
  END IF;

  -- Guarantee the intended uniqueness rule: one investment per (participant_id, presentation_id)
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'investments'::regclass
      AND conname = 'uq_investment_participant_presentation'
  ) THEN
    ALTER TABLE investments
      ADD CONSTRAINT uq_investment_participant_presentation
      UNIQUE (participant_id, presentation_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_investments_presentation
  ON investments (presentation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_investments_participant
  ON investments (participant_id, created_at DESC);

COMMIT;
