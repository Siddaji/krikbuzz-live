# KRiKBUZZ LIVE

A full-stack live cricket fan platform with real-time WebSocket score delivery, realistic ball-by-ball simulation, optional real CricketData integration, detailed ESPNcricinfo-style scorecards, over-run predictions, leaderboard, moderated fan chat, and grounded AI match insights.

---

## Key Features

- **Live Match Centre & Scoreboard**: Real-time score, overs, run rate, status badge, dynamic innings label, and ball-by-ball commentary feed.
- **Detailed Cricket Scorecard**: Batting table (`R`, `B`, `4s`, `6s`, `SR`, dismissal), bowling table (`O`, `M`, `R`, `W`, `Econ`, `WD`, `NB`), extras breakdown (`b`, `lb`, `wd`, `nb`, total), fall of wickets, partnerships with proportional bars, multi-innings tabs, and collapsible long histories (latest 6 shown by default when > 6).
- **Realistic Ball-by-Ball Simulator**: Maintains two active batters at the crease, rotates strike on odd runs and over ends, replaces dismissed batters in batting order without returning dismissed players, rotates bowlers without consecutive overs, and transitions innings at 10 wickets or 120 legal balls.
- **Real CricketData Integration (Isolated)**: Optional backend-only adapter for CricketData `v1/match_info` and `v1/match_scorecard` with Zod validation, timeouts, TTL caching, stale-on-error fallback, manual refresh, opt-in 60 s polling, and WebSocket `live_update` broadcasts. No simulated deliveries are injected into real matches.
- **Predictions & Leaderboard**: Authenticated next-over run-bucket predictions (`0-5`, `6-10`, `11+`), locked once the first delivery of an over is bowled, scored automatically at over completion (`10` exact, `3` adjacent, `0` otherwise), with PostgreSQL-backed leaderboard rankings.
- **Moderated Fan Chat**: Persisted PostgreSQL chat with real-time WebSocket broadcast, Gemini moderation + local fallback (HTTP `422` on rejection), and per-user rate limiting (5 accepted messages per 10 seconds, HTTP `429`).
- **Ask the Match (Grounded AI)**: Deterministic PostgreSQL fact retrieval (top scorer, total runs, wickets, run rate, boundaries, latest delivery) rewritten naturally by Gemini with a numeric preservation guard; unsupported questions return `"I cannot answer that from the available match data."`.
- **Reliable WebSockets**: Native `ws` server with sequence-ordered replay (`?matchId=<id>&since=<seq>`), live-during-replay buffering, deduplication, and 30-second ping/pong heartbeats.
- **Accessible Toast Notifications & Error Handling**: Global notification system with duplicate suppression, auto-dismiss, manual dismissal, smooth enter/exit animations, and consistent HTTP `400`/`401`/`403`/`404`/`409`/`422`/`429`/`500`/`502`/`503` + network handling.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Vitest, Testing Library, oxlint |
| **Backend** | Node.js, Express 5, TypeScript, Prisma ORM 6, Zod 4, JWT (`jsonwebtoken`), `bcryptjs`, `ws`, `helmet`, `cors`, `express-rate-limit` |
| **Database** | PostgreSQL (Neon-compatible) |
| **AI & Data Providers** | Google Gemini API (server-side only), CricketData v1 API (optional, server-side only) |
| **Deployment** | Vercel (frontend), Render (backend), Neon (PostgreSQL) |

---

## System Architecture

```mermaid
flowchart LR
  Browser["React 19 + Vite Client"] -->|REST /api/*| API["Express 5 API Server"]
  Browser <-->|WS /ws?matchId&since| WS["Native ws Server"]
  API --> Prisma["Prisma ORM"]
  Prisma --> DB[("PostgreSQL (Neon)")]
  Sim["Simulator Loop (3s)"] --> Prisma
  Sim --> WS
  API --> Gemini["Google Gemini API"]
  API --> CD["CricketData v1 API (Optional)"]
  WS --> DB
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed component, database ER, authentication, replay, simulator, and AI flow diagrams.

---

## Folder Structure

```text
krikbuzz-live/
├── client/
│   ├── src/
│   │   ├── components/
│   │   │   ├── RealMatchPanel.tsx       # Isolated CricketData real match view
│   │   │   ├── RealMatchPanel.test.tsx
│   │   │   ├── Scorecard.tsx            # Detailed batting/bowling/extras/FoW/partnerships
│   │   │   ├── Scorecard.test.tsx
│   │   │   ├── scorecardTypes.ts        # Shared types + live WS incremental updater
│   │   │   ├── ToastProvider.tsx        # Global accessible notification provider
│   │   │   ├── ToastProvider.test.tsx
│   │   │   └── toastContext.ts          # ToastContext & useNotifications hook
│   │   ├── test/setup.ts
│   │   ├── App.tsx
│   │   ├── App.test.tsx
│   │   ├── index.css
│   │   └── main.tsx
│   ├── .env.example
│   ├── package.json
│   └── vite.config.ts
├── server/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   ├── scripts/
│   │   ├── gemini-live-verification.ts
│   │   └── websocket-load-test.ts
│   ├── src/
│   │   ├── config/
│   │   │   ├── env.ts
│   │   │   └── prisma.ts
│   │   ├── middleware/
│   │   │   ├── auth.ts
│   │   │   └── errors.ts
│   │   ├── routes/
│   │   │   ├── auth.ts
│   │   │   ├── engagement.ts
│   │   │   ├── live.ts
│   │   │   ├── matches.ts
│   │   │   ├── auth-predictions.integration.test.ts
│   │   │   └── chat-ai.integration.test.ts
│   │   ├── services/
│   │   │   ├── ai.ts
│   │   │   ├── cricketdata.ts
│   │   │   ├── cricketdata.test.ts
│   │   │   ├── scorecard.ts
│   │   │   ├── scorecard.test.ts
│   │   │   ├── simulator.ts
│   │   │   ├── simulator.test.ts
│   │   │   ├── simulator-realism.test.ts
│   │   │   ├── websocket.ts
│   │   │   └── websocket.integration.test.ts
│   │   ├── app.ts
│   │   ├── app.test.ts
│   │   └── server.ts
│   ├── .env.example
│   └── package.json
├── docs/
│   ├── ARCHITECTURE.md
│   └── DEPLOYMENT.md
├── AI_USAGE.md
├── ARCHITECTURE.md
├── render.yaml
├── vercel.json
└── README.md
```

---

## Prerequisites

- **Node.js** 20+ and **npm**
- **PostgreSQL** database (local or [Neon](https://neon.tech/))
- Optional: **Google Gemini API key** (falls back to deterministic commentary/moderation/answers when omitted)
- Optional: **CricketData API key** (only required for the `Real Match` tab)

---

## Local Setup & Running

### 1. Backend (`server/`)

```powershell
cd server
Copy-Item .env.example .env
# Edit .env with your DATABASE_URL and a strong JWT_SECRET (min 32 chars)
npm install
npx prisma generate
npx prisma migrate deploy
npm run dev
```

The API and WebSocket server start on `http://localhost:4000` (configurable via `PORT`).

### 2. Frontend (`client/`)

In a separate terminal:

```powershell
cd client
Copy-Item .env.example .env
npm install
npm run dev
```

The Vite dev server runs on `http://localhost:5173` and proxies `/api` and `/ws` to `http://localhost:4000`.

---

## Environment Variables

### Backend (`server/.env`)

| Variable | Required | Default | Description |
| --- | :---: | --- | --- |
| `DATABASE_URL` | **Yes** | — | PostgreSQL connection string (Neon requires `?sslmode=require`) |
| `JWT_SECRET` | **Yes** (prod) | Dev placeholder | Secret used to sign/verify JWTs (minimum 32 characters) |
| `JWT_EXPIRES_IN` | No | `7d` | Configured token lifetime string |
| `GEMINI_API_KEY` | No | — | Server-only Google Gemini API key; if empty, deterministic fallbacks are used |
| `GEMINI_MODEL` | No | `gemini-flash-lite-latest` | Gemini model ID |
| `CRICKETDATA_API_KEY` | No | — | Server-only CricketData API key for `/api/live/*` |
| `CRICKETDATA_BASE_URL` | No | `https://api.cricapi.com/v1` | CricketData API base URL |
| `CRICKETDATA_LIVE_MATCH_ID` | No | — | Default match UUID pre-filled in the Real Match tab |
| `CRICKETDATA_CACHE_TTL_MS` | No | `60000` | In-memory cache TTL in ms (min `5000`) |
| `CRICKETDATA_TIMEOUT_MS` | No | `10000` | Request abort timeout in ms (min `1000`) |
| `PORT` | No | `4000` | HTTP & WebSocket server port |
| `CORS_ORIGIN` | No | `http://localhost:5173` | Allowed origin(s), comma-separated |
| `SIMULATOR_INTERVAL_MS` | No | `3000` | Demo simulator interval in ms (min `3000`) |
| `NODE_ENV` | No | `development` | Set to `production` in deployed environments |

### Frontend (`client/.env`)

| Variable | Required | Default | Description |
| --- | :---: | --- | --- |
| `VITE_API_URL` | No (prod: **Yes**) | `""` | Backend base URL without trailing slash (empty locally to use Vite proxy) |
| `VITE_WS_URL` | No (prod: **Yes**) | `""` | Backend WebSocket base URL (`wss://...`, empty locally to use Vite proxy) |

---

## Authentication & Authorization

- Roles in `UserRole` enum: `FAN` (default on signup) and `ADMIN`.
- Passwords are hashed with `bcryptjs` (cost 12); `passwordHash` is never returned.
- `POST /api/auth/signup` rejects unknown fields (including `role` injection) via Zod `.strict()`.
- Protected endpoints require `Authorization: Bearer <token>`.
- `POST /api/matches/:id/simulate` requires `ADMIN` role (`403` for `FAN`).

---

## API Reference

All errors return JSON `{ "error": "<safe message>" }` (Zod validation errors also include `details`).

| Method | Endpoint | Auth | Request | Success | Common Errors |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | — | `200` `{ status, timestamp }` | — |
| `POST` | `/api/auth/signup` | Public | `{ name, email, password }` | `201` `{ token, user }` | `400`, `409` |
| `POST` | `/api/auth/login` | Public | `{ email, password }` | `200` `{ token, user }` | `400`, `401` |
| `GET` | `/api/matches` | Public | — | `200` `Match[]` | `500` |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Query `since` (int ≥ 0) | `200` `Ball[]` | `400`, `404` |
| `GET` | `/api/matches/:id/scorecard` | Public | — | `200` `ScorecardResponse` | `400`, `404` |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ bucket: "0-5" \| "6-10" \| "11+", overNumber? }` | `201` `Prediction` | `400`, `401`, `404`, `409` |
| `GET` | `/api/matches/:id/predictions/me` | Bearer | — | `200` `{ nextUnlockedOver, predictions }` | `401`, `404` |
| `GET` | `/api/matches/:id/leaderboard` | Public | — | `200` `Array<{ rank, userId, name, points }>` | `404` |
| `POST` | `/api/matches/:id/simulate` | Admin | `{}` | `201` `Ball` | `401`, `403`, `404` |
| `GET` | `/api/matches/:id/chat` | Public | — | `200` `ChatMessage[]` (last 100) | `404` |
| `POST` | `/api/matches/:id/chat` | Bearer | `{ text }` (1–500 chars) | `201` `ChatMessage` | `400`, `401`, `404`, `422`, `429` |
| `POST` | `/api/matches/:id/ask` | Public | `{ question }` (3–500 chars) | `200` `{ answer }` | `400`, `404` |
| `GET` | `/api/live/status` | Public | — | `200` `{ configured, provider, defaultMatchId, cacheTtlMs }` | — |
| `GET` | `/api/live/matches/:id` | Public | Query `refresh=true` optional | `200` `RealMatchInfo` | `400`, `502`, `503`, `504` |
| `GET` | `/api/live/matches/:id/scorecard` | Public | Query `refresh=true` optional | `200` `RealMatchScorecardResult` | `400`, `502`, `503`, `504` |

### WebSocket Protocol (`/ws?matchId=<id>&since=<seq>`)

- **Ball frame**: `{ "type": "ball", "seq": <int>, "sentAt": <unix-ms>, "ball": <Ball> }`
- **Chat frame**: `{ "type": "chat", "matchId": "<id>", "message": <ChatMessage> }`
- **Real match frame**: `{ "type": "live_update", "matchId": "<id>", "kind": "match_info" | "scorecard", "data": ..., "sentAt": <unix-ms> }`

---

## Testing & Verification

```powershell
# Backend
cd server
npx prisma validate
npm run build
npm test

# Optional live verification (requires running backend & configured keys)
npm run test:ws-load
npm run test:gemini-live

# Frontend
cd ../client
npm run lint
npm run build
npm test
```

## Production Build & Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for complete instructions covering Neon PostgreSQL, Render (`render.yaml`), Vercel (`vercel.json`), CORS, environment variables, and post-deployment checks.

## Security Considerations

- All secrets (`DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `CRICKETDATA_API_KEY`) stay strictly on the backend and are ignored by Git (`server/.gitignore`).
- Error handlers suppress stack traces and redact API keys in upstream provider errors.
- Global rate limiting (`300 req/min`) plus per-user chat throttling (`5 messages / 10s`), `helmet` security headers, and strict `100kb` JSON body limit.
- In-flight Zod validation across auth, predictions, chat, Ask the Match, and CricketData provider responses.

## Known Limitations

- **CricketData Ball-by-Ball**: Not integrated because the verified match (`f39855ec-4746-4f00-9de8-f6623a4ee5e6`) reports `bbbEnabled: false`, and CricketData charges 10 credits/hit on the Lifetime Free plan.
- **CricketData Scorecard Fields**: `match_scorecard` does not return fall-of-wickets or partnership arrays; those sections render empty with an explanatory note on real matches.
- **Penalty Extras**: Always `0` because the `ExtraType` enum does not include a penalty value.
- **In-memory Rate Limit & Cache**: Chat rate-limit windows and CricketData response caches are stored in process memory (single-instance safe; resets on server restart).
- **Gemini Free-Tier Quotas**: Upstream HTTP `429` responses gracefully trigger deterministic fallback commentary/answers.
