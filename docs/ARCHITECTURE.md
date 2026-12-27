# Architecture — KRiKBUZZ LIVE

This document describes the architecture, data model, real-time protocol, simulator, real-match provider integration, and AI guardrails as implemented in this repository.

## 1. High-Level Request Flow

```mermaid
flowchart TB
  subgraph Client["Frontend (client/)"]
    App["App.tsx"]
    SC["Scorecard.tsx"]
    RMP["RealMatchPanel.tsx"]
    TP["ToastProvider.tsx"]
  end

  subgraph Server["Backend (server/)"]
    Express["Express 5 (app.ts)"]
    AuthR["/api/auth"]
    MatchR["/api/matches"]
    LiveR["/api/live"]
    WS["LiveWebSocket (/ws)"]
    Sim["simulator.ts"]
    AI["ai.ts"]
    CD["cricketdata.ts"]
  end

  DB[("PostgreSQL / Neon")]
  Gemini["Google Gemini API"]
  CricketData["CricketData v1 API"]

  App --> Express
  App <--> WS
  RMP --> LiveR
  SC --> App
  SC --> RMP
  TP --> App

  Express --> AuthR
  Express --> MatchR
  Express --> LiveR
  AuthR --> DB
  MatchR --> DB
  MatchR --> AI
  LiveR --> CD
  LiveR --> WS
  CD --> CricketData
  AI --> Gemini
  Sim --> DB
  Sim --> AI
  Sim --> WS
  WS --> DB
```

## 2. Frontend Architecture

- **Framework**: React 19 + TypeScript + Vite 8 + Tailwind CSS v4.
- **State management**: Local React state/hooks in `App.tsx`, `Scorecard.tsx`, `RealMatchPanel.tsx`, and `ToastProvider.tsx`. JWT and user display name persist in `localStorage` (`krikbuzz_token`, `krikbuzz_name`).
- **Source separation**: A top-level tab switcher toggles between **Demo Simulator** (default, backed by `/api/matches/*` and `/ws`) and **Real Match** (`RealMatchPanel.tsx`, backed by `/api/live/*`).
- **Live updates**: Incoming WebSocket `ball` frames update the scoreboard, ball feed, and detailed scorecard incrementally in memory via `applyBallToScorecard` (`scorecardTypes.ts`). Reconnects trigger recovery fetches for the scorecard and replay missed balls via `since=<lastSeq>`.
- **Notifications**: `ToastProvider` manages success/error/warning/info toasts with signature deduplication, auto-dismiss, manual dismissal, smooth enter/exit animations, and ARIA `status`/`alert` roles.

## 3. Backend Architecture

- **Express 5 (`src/app.ts`)**: `helmet`, configurable `cors`, `100kb` JSON limit, global `express-rate-limit` (`300 req/min`), `/api/health`, route modules (`auth`, `live`, `matches`, `engagement`), `/api/*` 404 catch-all, and centralized `errorHandler`.
- **Error Handling (`src/middleware/errors.ts`)**: Maps `ZodError` (`400`), malformed JSON (`400`), `HttpError` (explicit status), Prisma `P2025` (`404`), `P2002` (`409`), `P2028` (`503`), and unknown errors (`500`, without stack traces or internal details).
- **Server bootstrap (`src/server.ts`)**: Attaches `LiveWebSocket` to the HTTP server, injects it into `matches`, `engagement`, and `live` routers, ensures the `"demo"` match exists, and starts the simulator interval (`SIMULATOR_INTERVAL_MS`, minimum 3000 ms).

## 4. Database Schema & Relationships

```mermaid
erDiagram
  User ||--o{ Prediction : submits
  User ||--o{ ChatMessage : sends
  Match ||--o{ Ball : records
  Match ||--o{ Prediction : scopes
  Match ||--o{ OverResult : summarizes
  Match ||--o{ ChatMessage : hosts

  User {
    string id PK
    string name
    string email UK
    string passwordHash
    enum role "FAN | ADMIN"
  }
  Match {
    string id PK
    string title
    string teamA
    string teamB
    string battingTeam
    string bowlingTeam
    enum status "LIVE | COMPLETED"
    int cycleNumber
    int currentInnings
    int totalRuns
    int wickets
    int legalBalls
    int lastSeq
  }
  Ball {
    string id PK
    string matchId FK
    int seq
    int cycleNumber
    int innings
    int overNumber
    int ballNumber
    string batterName
    string bowlerName
    int batterRuns
    int extraRuns
    int totalRuns
    bool isLegal
    bool isWicket
    enum extraType
    string dismissalType
    string commentary
    enum commentarySource
  }
  Prediction {
    string id PK
    string userId FK
    string matchId FK
    int cycleNumber
    int innings
    int overNumber
    enum bucket
    int points
    enum status
  }
  OverResult {
    string id PK
    string matchId FK
    int cycleNumber
    int innings
    int overNumber
    int totalRuns
    enum bucket
  }
  ChatMessage {
    string id PK
    string matchId FK
    string userId FK
    string text
  }
```

## 5. Authentication Flow

1. User submits signup (`name`, `email`, `password`) or login (`email`, `password`).
2. `auth.ts` validates with Zod `.strict()`, hashes/compares passwords via `bcryptjs` (cost 12), and signs a JWT containing `{ id, role }`.
3. Client stores the token in `localStorage` and sends `Authorization: Bearer <token>` on protected requests (`predictions`, `predictions/me`, `chat`, `simulate`).
4. `requireAuth` rejects missing/expired tokens with `401`. `requireRole("ADMIN")` restricts manual simulation to admins (`403` for `FAN`).

## 6. Simulator Flow (`src/services/simulator.ts`)

- Opens a `Serializable` Prisma transaction with row-level `SELECT ... FOR UPDATE` on `Match` (`maxWait: 10000`, `timeout: 15000`).
- If `wickets >= 10` or `legalBalls >= 120`, transitions innings (`1 → 2` swapping teams, or `2 → next cycleNumber, innings 1`).
- Calls `deriveCreaseState` over persisted `Ball` rows for the current `(cycleNumber, innings)` to maintain exactly two active batters, rotate strike on odd runs and over ends, replace dismissed batters without returning them, and rotate bowlers without consecutive overs.
- Generates an extra-aware delivery (`NONE`, `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`) and realistic dismissal (`c <fielder> b <bowler>`, `bowled`, `lbw`, `run out`), persists `Ball`, updates `Match` totals, and scores completed overs via `scoreOverPredictions`.
- After commit, asynchronously generates and persists AI commentary without blocking WebSocket broadcast.

## 7. Real-Match Provider Flow (`src/services/cricketdata.ts`)

1. Client calls `GET /api/live/status`, then `GET /api/live/matches/:id` and `GET /api/live/matches/:id/scorecard`.
2. Adapter checks in-memory TTL cache (`CRICKETDATA_CACHE_TTL_MS`, default 60 s; manual `?refresh=true` respects a 15 s cooldown).
3. On cache miss, fetches CricketData v1 with `AbortController` timeout (`10 s`), validates via Zod, redacts the API key in any error message, and normalizes to `RealMatchInfo` / `ScorecardResponse`.
4. If the upstream request fails and a cached entry exists, returns the cached entry with `stale: true`.
5. Broadcasts `{ type: "live_update", matchId, kind, data, sentAt }` to WebSocket clients subscribed to that `matchId`.

## 8. WebSocket Connection & Replay Flow (`src/services/websocket.ts`)

```mermaid
sequenceDiagram
  participant C as Client
  participant WS as LiveWebSocket
  participant DB as PostgreSQL

  C->>WS: Connect /ws?matchId=demo&since=10
  WS->>DB: loadThrough(demo, 10, current)
  Note over WS: mode = "replaying" (live seqs buffered in bufferedSeqs)
  DB-->>WS: Balls 11..15
  WS-->>C: Send ball 11..15 in order
  Note over WS: Flush any bufferedSeqs via DB catch-up
  Note over WS: mode = "live"
  WS-->>C: Stream ball 16, 17... (ordered, deduplicated)
  WS->>C: ping every 30s (terminate if no pong)
```

## 9. AI Integration & Deterministic Guard (`src/services/ai.ts`)

- **Commentary**: Asynchronous Gemini prompt using only delivery & match fields; falls back to deterministic lines if Gemini is missing or returns an error.
- **Moderation**: Local abusive-word regex check + Gemini JSON `{ allowed, reason }` decision before persistence or broadcast. Blocked messages return HTTP `422`.
- **Ask the Match**: Queries PostgreSQL deterministically for top scorer, total runs, wickets, run rate, boundaries, or latest delivery. Unsupported questions return `"I cannot answer that from the available match data."`. When Gemini rewrites a deterministic answer, a numeric guard verifies every number from the PostgreSQL answer is preserved; otherwise the deterministic answer is returned verbatim.
