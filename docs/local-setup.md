# Local Wi-Fi Setup & Laptop-to-Mobile Testing Guide

## 1. Windows PostgreSQL Check & Startup

Verify PostgreSQL service status in PowerShell:
```powershell
Get-Service *postgres*
```
If the service is stopped, start it (or start via `services.msc`):
```powershell
Start-Service postgresql*
```

## 2. Create Database & Run Migrations
```powershell
psql -U postgres -h localhost -p 5432 -c "CREATE DATABASE virtual_investment_game;"
cd "D:\math website\backend"
npm run db:migrate
npm run db:seed
```

## 3. Start the Backend & Frontend Server
```powershell
cd "D:\math website\backend"
npm start
```
The server prints your laptop URL (`http://localhost:3000`) and your LAN IPv4 URL (`http://<LAPTOP-IP>:3000`).

## 4. Physical Laptop-to-Mobile Verification Checklist

Use this checklist once PostgreSQL is running locally:

1. **Laptop:** Open `http://localhost:3000/admin/` and log in with `ADMIN1_EMAIL` and `ADMIN1_PASSWORD` from `.env`.
2. **Mobile:** Connect to the same Wi-Fi network and open `http://<LAPTOP-IP>:3000/participant/`.
3. **Registration / Login:** Register a new participant from mobile (or use a seeded participant), approve on laptop Admin Console if pending, verify the mobile wallet shows `1,000` virtual coins.
4. **Start Presentation:** Create/select Presentation #1 on laptop and click **Start**. Verify the mobile screen updates automatically without refreshing and shows the live countdown timer.
5. **Submit Investment:** On mobile, submit `200` coins, review the finality modal, and confirm. Verify mobile balance drops to `800` and laptop Live Monitoring updates immediately.
6. **End Presentation:** Click **Close Investments** (or let the 30-second understanding timer expire) from laptop. Verify mobile investment form locks immediately.
7. **Refresh Recovery:** Refresh the mobile browser and verify it restores the latest balance, history, and presentation phase directly from PostgreSQL.
8. **Wi-Fi Drop Recovery:** Turn mobile Wi-Fi off, then back on, and verify the connection pill switches back to `Live` and fetches authoritative state automatically.
