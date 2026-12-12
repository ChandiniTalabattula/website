# REST API & Socket.IO Documentation

## REST Endpoints (`/api`)

### Authentication
- `POST /api/auth/register` — Self-register participant account.
- `POST /api/auth/login/participant` — Participant login (sets `HttpOnly` JWT cookie).
- `POST /api/auth/login/admin` — Administrator login (sets `HttpOnly` JWT cookie).
- `POST /api/auth/logout` — Clears session cookie.
- `GET /api/auth/me` — Returns current authenticated user & wallet (`requireAuth`).

### Event & Settings
- `GET /api/event/status` — Public live event snapshot.
- `GET /api/event/admin-overview` — Admin metrics, live connected counts, recent activity (`ADMIN`).
- `PUT /api/event/settings` — Update title, description, durations, auto-approve, and investment phase flags (`ADMIN`).

### Participants & Wallet
- `GET /api/participants/me/dashboard` — Full participant dashboard payload (`PARTICIPANT`).
- `GET /api/wallet/me` — Wallet balance and ledger history (`PARTICIPANT`).
- `GET /api/participants` — List/search/filter participants (`ADMIN`).
- `POST /api/participants` — Admin-created participant (`ADMIN`).
- `POST /api/participants/approve-all` — Bulk activate pending self-registrations (`ADMIN`).
- `GET /api/participants/:id` — Participant profile detail (`ADMIN`).
- `PATCH /api/participants/:id/status` — Activate (grants 1,000 coins on first activation) or deactivate (`ADMIN`).

### Presentations & Workflow
- `GET /api/presentations` — List sequential presentations (`requireAuth`).
- `POST /api/presentations` — Create presentation (`ADMIN`).
- `PUT /api/presentations/:id` — Edit waiting presentation (`ADMIN`).
- `POST /api/presentations/:id/start` — Start presentation & authoritative deadline (`ADMIN`).
- `POST /api/presentations/:id/pause` — Pause active/understanding presentation preserving remaining seconds (`ADMIN`).
- `POST /api/presentations/:id/resume` — Resume paused presentation (`ADMIN`).
- `POST /api/presentations/:id/understanding` — Transition to 30s understanding period (`ADMIN`).
- `POST /api/presentations/:id/end` — Close investments (`ADMIN`).
- `GET /api/presentations/:id/distribution` — View 75%/25% breakdown (`ADMIN`).
- `POST /api/presentations/:id/complete` — Atomically settle 75%/25% rewards & mark completed (`ADMIN`).
- `POST /api/presentations/next` — Advance active pointer to next waiting presentation (`ADMIN`).

### Investments, Results & Audit
- `POST /api/investments` — Submit confirmed whole-number investment `>= 100` (`PARTICIPANT`).
- `GET /api/investments/me` — Own investment history (`PARTICIPANT`).
- `GET /api/investments/admin` — Live monitoring transactions (`ADMIN`).
- `GET /api/results` — Published Final Top 10 or provisional standings (`requireAuth`).
- `GET /api/results/preview` — Admin Top 10 preview & completion check (`ADMIN`).
- `POST /api/results/publish` — Publish Final Top 10 after all presentations complete (`ADMIN`).
- `GET /api/audit-logs` — Administrator audit trail (`ADMIN`).

## Socket.IO Events
- Public / All: `event:statusChanged`, `presentation:started`, `presentation:paused`, `presentation:resumed`, `presentation:understanding`, `presentation:ended`, `presentation:completed`, `timer:tick`, `results:published`
- Participant Private (`user:<id>`): `wallet:updated`, `investment:confirmed`, `account:statusChanged`
- Admin Room (`admins`): `investment:created`, `participant:registered`, `participant:updated`, `participant:bulkApproved`, `monitoring:connectedCount`
