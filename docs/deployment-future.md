# Phase 10: Future Online Deployment Preparation (Not Deployed Yet)

When you are ready to deploy online after local laptop-to-mobile Wi-Fi testing succeeds:

1. **Managed PostgreSQL**: Provision a managed PostgreSQL instance with SSL enabled (`ssl: { rejectUnauthorized: true }`) and run `npm run db:migrate && npm run db:seed`.
2. **HTTPS & Secure Cookies**: Host behind a reverse proxy (Nginx, Caddy, Render, Railway, or Fly.io) with TLS (`https://`). Set `NODE_ENV=production` so Express sets `Secure` auth cookies automatically.
3. **Explicit `CORS_ORIGINS`**: Set `CORS_ORIGINS=https://your-event-domain.com` in production environment variables.
4. **Secrets Management**: Rotate `JWT_SECRET`, `ADMIN1_PASSWORD`, and `ADMIN2_PASSWORD` using production secret managers (never reuse local test passwords).
5. **Process & Scaling**: Use a single authoritative Node.js instance (or Socket.IO Redis adapter if scaling horizontally) so the 1-second timer tick runs once globally.
6. **Pre-Event Database Backup**: Schedule automated `pg_dump` snapshots before and immediately after the live college event.
