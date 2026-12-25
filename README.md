# KriKBuzz Live

A full-stack live cricket fan experience built for India AI Open Round 2.

## Stack

- React 19, TypeScript, Vite, Tailwind CSS
- Node.js, Express, TypeScript
- PostgreSQL, Prisma
- Native WebSockets with `ws`
- JWT, bcrypt, Zod
- Gemini API for commentary, moderation and match questions

## Local setup

```powershell
cd server
Copy-Item .env.example .env
npm install
npx prisma generate
npx prisma migrate deploy
npm run dev
```

In another terminal:

```powershell
cd client
Copy-Item .env.example .env
npm install
npm run dev
```

Set `DATABASE_URL` to a reachable PostgreSQL/Neon database before starting migrations or integration flows.

## API

- `GET /api/health`
- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>`
- `POST /api/matches/:id/predictions`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat`
- `POST /api/matches/:id/ask`
- `POST /api/matches/:id/simulate`

WebSocket: `/ws?matchId=<id>&since=<seq>`. Ball deliveries use `{ "type": "ball", "seq": <integer>, "sentAt": <unix-ms>, "ball": ... }`. `sentAt` is the server send timestamp used for load-test latency measurements.

## Testing

```powershell
cd server
npm test
npm run build
cd ../client
npm run build
```

Database-backed integration and WebSocket verification require the configured PostgreSQL database to be reachable.
