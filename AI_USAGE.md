# AI usage

Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` on the backend. AI calls are server-only; API keys are never placed in Vite or source files.

## Commentary

Every delivery starts an asynchronous commentary generation task. Broadcasting is not awaited or blocked. The task stores commentary and a generation timestamp in the Ball row.

## Ask the Match

The backend retrieves the match score, wickets, legal-ball count, recent balls and recent over results from PostgreSQL, then sends those facts to Gemini. Unsupported questions receive: `I cannot answer that from the available match data.`.

## Moderation

Chat text is checked against Gemini before persistence and broadcasting. Gemini output must identify allow/block. Abusive content returns HTTP 422. The endpoint also enforces five accepted messages per ten-second window per user.
