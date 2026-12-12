# REST API & Socket.IO Documentation

## Math Club Live Game Endpoints (`/api/game`)
- `POST /api/game/team-enter` — Team self-registration or re-entry using `teamName`, `jntu1`, and `jntu2` (sets `HttpOnly` JWT cookie).
- `GET /api/game/state` — Authoritative state snapshot filtered by role (`PARTICIPANT` receives own wallet/ledger and safe team statuses; `ADMIN` receives live investments, JNTU details, full ledger, connected count, and audit logs).
- `POST /api/game/invest` — Submit whole-number virtual coin investment (`PARTICIPANT` or `ADMIN` on behalf of a team).
- `POST /api/game/presentations/start` — Step 1: Start presenting stage for a selected team (`ADMIN`).
- `POST /api/game/presentations/skip` — Skip currently presenting team before auction opens (`ADMIN`).
- `POST /api/game/presentations/open-auction` — Step 2: Open timed circular auction (`ADMIN`).
- `POST /api/game/presentations/pause` / `resume` / `adjust` / `restart` — Authoritative server timer controls (`ADMIN`).
- `POST /api/game/presentations/close` — Step 3: Close auction now and atomically settle 75% / 25% coin shares (`ADMIN`).
- `PUT /api/game/settings` — Update event title, auction seconds, minimum investment, minimum teams to back, starting coins, registration open, and leaderboard visibility (`ADMIN`).
- `PATCH /api/game/teams/:id` / `DELETE /api/game/teams/:id` — Admin edit team name/JNTU/coins (audited) or remove unused team (`ADMIN`).
- `POST /api/game/results/publish` / `unpublish` — Publish or hide Final Top 10 after all teams present (`ADMIN`).
- `POST /api/game/reset` — Reset coins & results (`keep_teams`) or remove all teams (`clear_all`) (`ADMIN`).

## Core Auth, Presentations & Results Endpoints (`/api`)
- `GET /api/health` — Database connectivity check.
- `POST /api/auth/login/admin` — Fixed administrator sign-in (`email`, `password`).
- `POST /api/auth/logout` — Clear session cookie.
- `GET /api/auth/me` — Current authenticated user (`requireAuth`).
- `GET /api/results` / `/api/results/preview` / `POST /api/results/publish` — Final Top 10 ranking & publication.
- `GET /api/audit-logs` — Administrator audit trail (`ADMIN`).

## Socket.IO Events
- `game:updated` — Trigger authoritative state sync across connected laptop & mobile browsers.
- `timer:tick` — 1-second authoritative server countdown sync (`deadlineEpochMs`, `totalMs`, `remainingSeconds`, `serverTimeEpochMs`).
- `presentation:started`, `presentation:paused`, `presentation:resumed`, `presentation:completed`, `results:published`.
