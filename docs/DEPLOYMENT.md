# Deployment Guide — KRiKBUZZ LIVE

This project is designed for deployment across **Neon PostgreSQL**, **Render** (backend API + WebSocket server), and **Vercel** (frontend SPA).

---

## 1. Database — Neon PostgreSQL

1. Create a PostgreSQL project on [Neon](https://neon.tech/).
2. Copy the connection string (ensure it includes `?sslmode=require`).
3. Apply migrations from your local machine or let Render run them via `preDeployCommand`:

```powershell
cd server
$env:DATABASE_URL="postgresql://USER:PASSWORD@HOST/DB?sslmode=require"
npx prisma migrate deploy
npx prisma migrate status
```

Expected output: `2 migrations found in prisma/migrations` and `Database schema is up to date!`.

---

## 2. Backend — Render (`render.yaml`)

The repository includes [render.yaml](file:///c:/Users/user/Desktop/krikbuzz-live/render.yaml):

- **Root directory**: `server`
- **Build command**: `npm install && npx prisma generate && npm run build`
- **Pre-deploy command**: `npx prisma migrate deploy`
- **Start command**: `npm start`
- **Health check path**: `/api/health`

### Required Render Environment Variables

| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Your Neon PostgreSQL connection string (`?sslmode=require`) |
| `JWT_SECRET` | Auto-generated or strong random string (≥ 32 characters) |
| `CORS_ORIGIN` | Your deployed Vercel frontend URL (e.g. `https://your-app.vercel.app`, no trailing slash) |

### Optional Render Environment Variables

| Key | Recommended Value |
| --- | --- |
| `JWT_EXPIRES_IN` | `7d` |
| `GEMINI_API_KEY` | Your Google Gemini API key (server-side only) |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` |
| `CRICKETDATA_API_KEY` | Your CricketData API key (server-side only) |
| `CRICKETDATA_BASE_URL` | `https://api.cricapi.com/v1` |
| `CRICKETDATA_LIVE_MATCH_ID` | `f39855ec-4746-4f00-9de8-f6623a4ee5e6` |
| `CRICKETDATA_CACHE_TTL_MS` | `60000` |
| `CRICKETDATA_TIMEOUT_MS` | `10000` |
| `SIMULATOR_INTERVAL_MS` | `3000` |

> **Never** place `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, or `CRICKETDATA_API_KEY` in Vercel/frontend environment variables.

---

## 3. Frontend — Vercel (`vercel.json`)

The repository includes [vercel.json](file:///c:/Users/user/Desktop/krikbuzz-live/vercel.json):

- **Install command**: `cd client && npm install`
- **Build command**: `cd client && npm run build`
- **Output directory**: `client/dist`
- **Framework**: `vite`
- **SPA rewrite**: `/(.*)` → `/index.html`

### Vercel Environment Variables

| Key | Value |
| --- | --- |
| `VITE_API_URL` | Your Render backend URL (e.g. `https://krikbuzz-live-api.onrender.com`, no trailing slash) |
| `VITE_WS_URL` | Your Render WebSocket URL (e.g. `wss://krikbuzz-live-api.onrender.com`, no trailing slash) |

After setting environment variables on Vercel, trigger a redeploy so Vite bakes them into the bundle.

---

## 4. CORS & Frontend/Backend Communication

- Set `CORS_ORIGIN` on Render to the exact Vercel origin (`https://<your-project>.vercel.app`). Multiple origins can be comma-separated.
- Confirm the frontend uses `https://` for `VITE_API_URL` and `wss://` for `VITE_WS_URL` (avoid mixed-content errors).

---

## 5. Post-Deployment Verification Checklist

1. `GET https://<render-url>/api/health` returns `200` `{ "status": "ok", "timestamp": "..." }`.
2. `GET https://<render-url>/api/matches` returns the `"demo"` match.
3. `GET https://<render-url>/api/live/status` returns `{ "configured": true, ... }` (if `CRICKETDATA_API_KEY` is set) and never exposes any key.
4. Open the Vercel URL in a browser:
   - Connection pill shows **`Live`** and score/commentary update every ~3 seconds.
   - Sign up / sign in / log out succeed with toast feedback.
   - Submit a prediction and verify it locks for that over and scores after 6 legal balls.
   - Send a normal chat message (appears once) and an abusive message (blocked with `422`).
   - Ask the Match answers a supported question and refuses an unsupported one.
   - Toggle **Real Match** and verify real match info & scorecard load (when `CRICKETDATA_API_KEY` is configured).
5. Check browser DevTools console for zero CORS, WebSocket, or runtime errors.
