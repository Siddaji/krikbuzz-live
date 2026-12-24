# Architecture

## Request flow

React calls the Express REST API. JWT tokens are included by the browser for protected prediction and chat endpoints. Prisma owns PostgreSQL transactions and persistence. The native `ws` server attaches to the same HTTP server and broadcasts only after simulator transactions complete.

## Ball simulation

`simulateDelivery` opens a serializable Prisma transaction, locks the Match row, generates an extra-aware delivery, increments a match-level sequence, and updates totals. The sixth legal ball creates an `OverResult` and scores pending predictions. The loop runs every three seconds, starts with the `demo` match, and can also be triggered through `POST /api/matches/demo/simulate`.

Wides and no-balls do not consume legal balls. Wickets and boundaries are represented in the persisted `Ball` model.

## Reconnect replay

The WebSocket connection parses `matchId` and `since`, replay-locks against database replay/broadcast operations, and sends history ordered by `seq`. The replay lock is held until historical replay finishes and live delivery cannot be broadcast out of order during the transition. Stale sockets are terminated with 30-second WebSocket heartbeats.

## Predictions

A unique PostgreSQL/user-match-over constraint prevents duplicate predictions. Interactive transactions lock Match state and validate the over window. Scoring awards 10 for an exact bucket, 3 for an adjacent bucket, and 0 otherwise.

## AI boundaries

Gemini receives only delivery data for commentary and stored match facts for Ask the Match. If Gemini is unavailable or a question cannot be supported by retrieved facts, the server uses deterministic fallback commentary or refuses fact-dependent questions. Chat moderation fails open only when Gemini is unavailable, while the local abusive-word fallback remains enabled.
