# NexPlan Cloud SaaS — Free Hosting & On-Premise Deployment Guide

## 1. Deploy the Web App Shell to Vercel (Free)
1. Push `standalone_planner_app/` to GitHub (or deploy directly with Vercel CLI: `npx vercel`).
2. In Vercel Project Settings:
   - **Root Directory**: `standalone_planner_app`
   - **Framework Preset**: `Vite`
   - **Environment Variable**:
     - `VITE_DEFAULT_RELAY_URL` = `https://<your-relay-app>.onrender.com`
3. Deploy — Vercel serves the lightweight UI shell globally over HTTPS (`dist/`). Zero client ERP data lives on Vercel.

---

## 2. Deploy the Zero-Knowledge Cloud Relay (Render / Railway / Fly.io Free Tier)
Deploy `standalone_planner_app/relay_server/` using its `Dockerfile` (Python 3.12 + FastAPI + WebSockets):
- **Environment Variables**:
  - `INEXO_JWT_SECRET` = strong 32+ char random string
  - `INEXO_CLOUD_GRANT_SECRET` = strong 32+ char shared secret (must match the `cloud_grant_secret` configured on client Streamers)
  - `ALLOWED_ORIGINS` = `https://<your-vercel-app>.vercel.app`
  - `ALLOW_UNREGISTERED_GATEWAYS` = `0` (production strict mode)
- Expose port `8787` (`https://` & `wss://` provided automatically by Render/Fly).

---

## 3. Client On-Premise Setup (Zero Inbound Ports)
### Option A: Client Uses Odoo (`custom_addons/inexo_streamer/`)
1. Install `inexo_planner_core`, `inexo_planner_inventory`, and `inexo_streamer`.
2. Open **Planner → Streamer Gateway (E2EE)**:
   - Set **Relay WebSocket URL** = `wss://<your-relay-app>.onrender.com/ws/streamer`
   - Set **Cloud SaaS Grant Secret** to match `INEXO_CLOUD_GRANT_SECRET`
   - Click **Connect Outbound Relay**
3. Copy **Gateway ID** + **Pairing Key**, log into your Vercel SaaS app as Org Admin → **Add Streamer**.

### Option B: Client Uses Another ERP (`standalone_streamer_agent/`)
1. Deploy `standalone_streamer_agent/` via Docker inside the client's LAN:
   ```bash
   docker build -t nexplan-agent .
   docker run -d --name nexplan-agent \
     -e GATEWAY_UID="<uuid>" \
     -e PAIRING_KEY="<secret>" \
     -e INEXO_CLOUD_GRANT_SECRET="<grant-secret>" \
     -e RELAY_WS_URL="wss://<your-relay-app>.onrender.com/ws/streamer" \
     nexplan-agent
   ```
2. Extend `connectors/base_erp.py` for Tally / ERPNext / Zoho / SAP / SQL.
