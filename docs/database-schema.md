# PostgreSQL Database Schema

Schema defined in [`database/migrations/001_initial_schema.sql`](../database/migrations/001_initial_schema.sql).

## Tables & Constraints

| Table | Purpose | Key Constraints |
|---|---|---|
| `schema_migrations` | Tracks applied SQL migration filenames | `filename UNIQUE` |
| `users` | Participants and the 2 fixed admins | `role IN ('PARTICIPANT','ADMIN')`, `participant_id UNIQUE`, `email UNIQUE`, trigger `enforce_max_two_admins` |
| `participant_profiles` | Department, roll no, registration source, approval metadata | `user_id PK/FK -> users(id)` |
| `wallets` | Authoritative coin balance per user | `user_id UNIQUE FK`, `initial_balance >= 0`, `current_balance >= 0` |
| `presentations` | Sequential pitch lineup & phase state | `presenter_id UNIQUE FK`, `presentation_order UNIQUE`, partial unique index `idx_single_active_presentation` |
| `presentation_sessions` | Authoritative `started_at`, `paused_at`, `ended_at`, `deadline` | `presentation_id UNIQUE FK -> presentations(id)` |
| `event_settings` | Singleton event configuration (`id = 1`) | `starting_coins = 1000`, `min_investment = 100`, explicit phase flags |
| `investments` | Immutable confirmed participant bids | `amount >= 100`, `CHECK (participant_id <> presenter_id)`, `UNIQUE (participant_id, presentation_id)`, `UNIQUE (participant_id, presenter_id)` |
| `wallet_transactions` | Immutable financial ledger (`INITIAL_GRANT`, `INVESTMENT_DEBIT`, `PRESENTER_REWARD`, `INVESTOR_REWARD`) | `amount > 0`, `balance_before >= 0`, `balance_after >= 0` |
| `presentation_distributions` | Settled 75%/25% pool summaries | `presentation_id UNIQUE FK` (prevents duplicate settlement) |
| `results` | Published official Final Top 10 snapshot | `rank BETWEEN 1 AND 10`, `user_id UNIQUE FK`, `investment_count > 0` |
| `audit_logs` | Admin audit log (`JSONB` details) | `administrator_id FK -> users(id)` |
