-- =============================================================================
-- Optional Sample SQL Reference (DO NOT store real administrator passwords in SQL)
-- To provision the 2 fixed administrators securely from .env, run:
--   cd backend && npm run db:seed
-- To also insert 5 sample participants (P001-P005) & 3 sample pitches for dev:
--   cd backend && npm run db:seed:demo
-- =============================================================================

SELECT event_title, event_status, starting_coins, min_investment
FROM event_settings
WHERE id = 1;
