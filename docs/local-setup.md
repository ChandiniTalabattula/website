# Local Wi-Fi Setup & Laptop-to-Mobile Testing Guide

## 1. Verify PostgreSQL 17 is Running
```powershell
Get-Service *postgres*
```
PostgreSQL 17 should show status `Running`.

## 2. Create the Database & Run Migrations + Admin Seed
Enter the `postgres` password you set during PostgreSQL installation in `D:\math website\.env` (`PGPASSWORD=...`), then run:
```powershell
psql -U postgres -h localhost -p 5432 -c "CREATE DATABASE YOUR_RANDOM_DB_NAME;"
cd "D:\math website\backend"
npm run db:migrate
npm run db:seed
```

## 3. Start the Application
```powershell
cd "D:\math website\backend"
npm start
```
The server listens on `0.0.0.0:3000` and prints your laptop and mobile URLs.

## 4. Physical Laptop-to-Mobile Verification Checklist
1. **Laptop:** Open `http://localhost:3000`, switch to **🔐 Admin**, and sign in with Admin 1 or Admin 2 email + password from `.env` (also reported in the setup report).
2. **Mobile:** Connect to the same Wi-Fi network and open `http://<LAPTOP-IP>:3000`.
3. **Team Entry:** Sign in on mobile with Team Name + two distinct 8–12 char JNTU numbers (e.g., `Prime Movers`, `24K41A0501`, `24K41A0502`). Verify the team receives `1,000` coins and appears immediately on the laptop Admin view.
4. **Auction Flow:** On laptop, select a team and click **Step 1: Start presentation**, then **Step 2: Open 1 min auction**. Verify mobile shows the circular SVG countdown ring ticking live.
5. **Invest:** Submit an investment (`>= 100`) on mobile and confirm. Verify mobile balance updates and laptop live pot updates immediately.
6. **Auto-Close & Distribution:** Let the timer reach `0:00` (or click **Step 3: Close auction now**). Verify 75% goes to the presenter and 25% is distributed proportionally to investors.
7. **Refresh & Wi-Fi Recovery:** Refresh mobile browser and toggle Wi-Fi off/on; confirm latest team balance and stage restore directly from PostgreSQL.
