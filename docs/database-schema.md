# PostgreSQL Database Schema

Schema defined across versioned migrations:
- [`database/migrations/001_initial_schema.sql`](../database/migrations/001_initial_schema.sql)
- [`database/migrations/002_math_club_teams.sql`](../database/migrations/002_math_club_teams.sql)

## Tables & Constraints

| Table | Purpose | Key Constraints |
|---|---|---|
| `schema_migrations` | Tracks applied SQL migration filenames | `filename UNIQUE` |
| `users` | Teams (`PARTICIPANT`) and 2 fixed admins (`ADMIN`) | `participant_id UNIQUE`, `email UNIQUE`, `member1_jntu`, `member2_jntu`, `chk_distinct_team_jntu`, triggers `enforce_max_two_admins` and `enforce_unique_team_jntu` |
| `participant_profiles` | Registration source and approval tracking | `user_id PK/FK -> users(id)` |
| `wallets` | Authoritative virtual coin balance per team | `user_id UNIQUE FK`, `initial_balance >= 0`, `current_balance >= 0` |
| `presentations` | Presentation stages (`WAITING`, `PRESENTING`, `ACTIVE`, `UNDERSTANDING`, `PAUSED`, `INVESTMENT_CLOSED`, `COMPLETED`) | `presenter_id UNIQUE FK`, `presentation_order UNIQUE`, partial index `idx_single_active_presentation` |
| `presentation_sessions` | Authoritative `started_at`, `paused_at`, `ended_at`, `deadline` | `presentation_id UNIQUE FK -> presentations(id)` |
| `event_settings` | Singleton event configuration (`id = 1`) | `starting_coins >= 0`, `min_investment >= 1`, `min_teams_to_back >= 0`, `registration_open`, `show_leaderboard` |
| `investments` | Immutable confirmed bids | `amount >= 1`, `CHECK (participant_id <> presenter_id)`, `UNIQUE (participant_id, presentation_id)`, `UNIQUE (participant_id, presenter_id)` |
| `wallet_transactions` | Immutable financial ledger (`INITIAL_GRANT`, `INVESTMENT_DEBIT`, `PRESENTER_REWARD`, `INVESTOR_REWARD`, `ADMIN_ADJUSTMENT`) | `amount > 0`, `balance_before >= 0`, `balance_after >= 0` |
| `presentation_distributions` | Settled 75%/25% pool summaries | `presentation_id UNIQUE FK` |
| `results` | Published official Final Top 10 snapshot | `rank BETWEEN 1 AND 10`, `user_id UNIQUE FK`, `investment_count > 0` |
| `audit_logs` | Admin audit log (`JSONB` details) | `administrator_id FK -> users(id)` |
