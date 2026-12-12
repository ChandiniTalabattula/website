# System Architecture

## Overview
VentureStage uses a 3-tier modular architecture designed for 200–500 concurrent local-network participants:

1. **Frontend (`frontend/`)**: Responsive HTML5, CSS3, and Vanilla JavaScript using Fetch API (`credentials: 'include'`) and the Socket.IO client. Dynamically resolves `API_ORIGIN` from `window.location` so both `http://localhost:3000` (laptop) and `http://<LAPTOP-IP>:3000` (mobile) work without hardcoded URLs.
2. **Backend (`backend/src/`)**: Modular Node.js + Express REST API and authenticated Socket.IO server bound to `0.0.0.0:PORT`.
   - **Routes & Controllers**: Handle HTTP request parsing, validation (`validators/`), and response formatting.
   - **Services**: Encapsulate all business rules (`authService`, `participantService`, `presentationService`, `timerService`, `investmentService`, `distributionService`, `rankingService`, `auditService`, `eventService`).
   - **Middleware**: JWT cookie/bearer verification against active PostgreSQL status (`authMiddleware`), RBAC (`roleMiddleware`), rate limiting (`rateLimitMiddleware`), security headers (`helmet`), and centralized error handling (`errorMiddleware`).
3. **Database (`database/` & PostgreSQL)**: Source of truth for all permanent state, enforced via foreign keys, `CHECK` constraints, `UNIQUE` constraints, partial unique indexes, triggers, and `SELECT ... FOR UPDATE` row locks inside ACID transactions.

## Authoritative Server Timer
- Presentation deadlines are stored in PostgreSQL (`presentation_sessions.deadline`).
- `timerService` ticks every 1 second, checks `deadline <= NOW()` inside a database transaction, automatically advances `ACTIVE -> UNDERSTANDING -> INVESTMENT_CLOSED`, and broadcasts `timer:tick` and phase events via Socket.IO.
- Browser clocks are used only to smooth visual display between 1-second server heartbeats; all investment eligibility checks validate `deadline > NOW()` inside PostgreSQL.

## Socket.IO Rooms & Privacy
- `public`: Landing page live status events (`event:statusChanged`, `timer:tick`, `results:published`).
- `participants`: Authenticated active participants.
- `user:<id>`: Private per-participant notifications (`wallet:updated`, `investment:confirmed`, `account:statusChanged`).
- `admins`: Authenticated administrators only (`investment:created`, `participant:registered`, `monitoring:connectedCount`).
