# VentureStage — Virtual Participant Investment Game

A complete full-stack web application for running a live college pitch and virtual coin investment event supporting 200–500 participants, 2 fixed administrators, sequential presentations, an authoritative server-side timer, real-time Socket.IO synchronization, 75%/25% pool distributions, and Final Top 10 competition rankings backed by PostgreSQL.

> **Important Notice:** All coins in this game are virtual and carry zero real-world monetary value.

---

## 1. Required Software (Windows)

1. **Node.js (v20+ recommended)** — Runs the Express backend, Socket.IO server, and hosts the frontend.
   - Check if installed:
     ```powershell
     node --version
     npm --version
     ```
2. **PostgreSQL (v14+ recommended)** — Permanent relational database storing users, wallets, presentations, investments, distributions, results, and audit logs.
   - Download installer: https://www.postgresql.org/download/windows/
   - During installation:
     - Keep default port `5432`.
     - Remember the `postgres` superuser password you enter!
     - Do **not** open port `5432` in Windows Firewall; only the Node.js backend talks to PostgreSQL locally.
3. **Git** (optional, already initialized for version control).

---

## 2. Step-by-Step Local Setup on Windows

Open **PowerShell** or **VS Code Terminal** inside `D:\math website`:

### Step 1: Install Backend Dependencies
```powershell
cd "D:\math website\backend"
npm install
```
*What this does:* Downloads Express, Socket.IO, PostgreSQL driver (`pg`), password hashing (`bcryptjs`), JWT, security middleware (`helmet`, `cors`, `express-rate-limit`), and test tools into `backend\node_modules`.

### Step 2: Create the PostgreSQL Database
Open **pgAdmin 4** OR run `psql` in PowerShell (replace `YOUR_POSTGRES_PASSWORD` when prompted):
```powershell
psql -U postgres -h localhost -p 5432
```
Inside the `psql` prompt, run:
```sql
CREATE DATABASE virtual_investment_game;
\q
```
*What this does:* Creates an empty PostgreSQL database named `virtual_investment_game`.
*(If `psql` is not recognized in PATH, add `C:\Program Files\PostgreSQL\16\bin` to Windows Environment Variables PATH or use pgAdmin 4 -> Right-click Databases -> Create -> Database -> `virtual_investment_game`.)*

### Step 3: Configure Environment Variables (`.env`)
From the project root `D:\math website`:
```powershell
cd "D:\math website"
Copy-Item .env.example .env
```
Open `D:\math website\.env` in VS Code and update:
1. `PGPASSWORD` — Set this to the `postgres` password you chose when installing PostgreSQL.
2. `JWT_SECRET` — Replace with a long random string (at least 32 characters).
3. `ADMIN1_EMAIL`, `ADMIN1_PASSWORD` and `ADMIN2_EMAIL`, `ADMIN2_PASSWORD` — Set secure passwords for the two fixed administrator accounts (never leave `ChangeMe...` placeholders).

### Step 4: Run Database Migrations
```powershell
cd "D:\math website\backend"
npm run db:migrate
```
*What this does:* Executes `database/migrations/001_initial_schema.sql` to create all 12 tables, foreign keys, unique constraints, wallet non-negative checks, indexes, and the max-2-admins trigger.

### Step 5: Provision the Two Fixed Administrator Accounts
```powershell
cd "D:\math website\backend"
npm run db:seed
```
*What this does:* Securely hashes `ADMIN1_PASSWORD` and `ADMIN2_PASSWORD` from `.env` using `bcryptjs` and inserts/updates the two fixed administrator accounts in PostgreSQL.

*(Optional for quick practice)* To also insert 5 sample participants (`P001`–`P005`, password `DemoPass123!`) and 3 sample presentations:
```powershell
npm run db:seed:demo
```

### Step 6: Start the Application (Backend + Frontend + Socket.IO)
```powershell
cd "D:\math website\backend"
npm start
```
The Express server listens on `0.0.0.0:3000` (configurable via `PORT` in `.env`), serves the APIs, runs Socket.IO, and hosts the `frontend\` website so Laptop and Mobile share one authoritative origin.

---

## 3. Opening the Application on Laptop and Mobile (Same Wi-Fi)

### A. On Your Laptop
Open a browser and visit:
- **Home / Landing Page:** `http://localhost:3000`
- **Participant Registration:** `http://localhost:3000/register.html`
- **Participant Portal:** `http://localhost:3000/participant/`
- **Administrator Console:** `http://localhost:3000/admin/`

### B. Find Your Laptop's Local IPv4 Address
When `npm start` runs, the terminal prints your local Wi-Fi URL automatically! You can also find it manually in PowerShell:
```powershell
ipconfig
```
Look under **Wireless LAN adapter Wi-Fi** -> **IPv4 Address** (for example: `192.168.1.25`).

### C. Allow Port `3000` Through Windows Firewall (One-Time Setup)
By default, Windows Firewall blocks incoming connections from other devices on Wi-Fi. Open **PowerShell as Administrator** and run:
```powershell
New-NetFirewallRule -DisplayName "VentureStage App Port 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
```
*Important:* Only allow TCP port `3000`. Do **not** open PostgreSQL port `5432` to the network.

### D. On Your Mobile Phone
1. Connect your mobile phone to the **exact same Wi-Fi network** as your laptop.
2. Open Chrome or Safari on your mobile phone.
3. Visit (using your laptop's IPv4 address):
   - **Home:** `http://192.168.x.x:3000`
   - **Participant Portal:** `http://192.168.x.x:3000/participant/`
   - **Registration:** `http://192.168.x.x:3000/register.html`

---

## 4. Running Automated Tests

```powershell
cd "D:\math website\backend"
```
- **Unit + API/Socket.IO Tests** (distribution math, Top 10 competition ranking, validators, state machine, HTTP/Auth/Concurrency/Socket.IO with in-memory test pool):
  ```powershell
  npm test
  ```
- **Live PostgreSQL Integration Tests** (requires PostgreSQL running and `.env` configured; WARNING: truncates test data in configured DB — point `PGDATABASE` to a test DB or run before live event!):
  ```powershell
  npm run test:db
  ```

---

## 5. Database Backup & Restore (Windows)

Before or after a live college event, back up the PostgreSQL database using `pg_dump`:
```powershell
pg_dump -U postgres -h localhost -p 5432 -F p -f "D:\math website\backup_event.sql" virtual_investment_game
```
To restore from a backup into a clean database:
```powershell
psql -U postgres -h localhost -p 5432 -d virtual_investment_game -f "D:\math website\backup_event.sql"
```

---

## 6. Troubleshooting Common Windows & Wi-Fi Issues

1. **Mobile browser cannot reach `http://LAPTOP-IP:3000` (timeout):**
   - Confirm both devices are on the same Wi-Fi (not Guest Wi-Fi or mobile data).
   - Some college/public Wi-Fi networks enable **AP Isolation** (client-to-client blocking). Test using a mobile hotspot or private home/lab router.
   - Verify the Windows network profile is set to **Private** (Settings -> Network & internet -> Wi-Fi -> Private network) and the Windows Firewall rule for port `3000` exists.
2. **`Migration failed: password authentication failed for user "postgres"`:**
   - Check `PGPASSWORD` in `D:\math website\.env` matches your PostgreSQL password.
3. **`ECONNREFUSED 127.0.0.1:5432`:**
   - PostgreSQL service is stopped. Open **Services** (`services.msc`), find `postgresql-x64-...`, and click **Start**.
4. **Participant registered on mobile cannot log in immediately:**
   - By default, self-registrations start as `PENDING` until an administrator clicks **Approve & Activate** (or **Approve All Pending**) in the Admin Console -> Participant Management, which credits their 1,000 starting virtual coins. Admins can also toggle auto-approval in **Event Settings**.

---

## 7. Further Documentation
- [Local Wi-Fi & Laptop-to-Mobile Testing Guide](docs/local-setup.md)
- [System Architecture](docs/architecture.md)
- [PostgreSQL Database Schema](docs/database-schema.md)
- [REST API & Socket.IO Reference](docs/api-documentation.md)
- [Future Online Deployment Preparation](docs/deployment-future.md)
