import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { env } from "./config/env.js";
import { authRouter } from "./routes/auth.js";
import { matchesRouter } from "./routes/matches.js";
import { engagementRouter } from "./routes/engagement.js";
import { liveRouter } from "./routes/live.js";
import { ensureDemoMatch } from "./services/simulator.js";
import { errorHandler } from "./middleware/errors.js";

export const app = express();
app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN.split(",").map((item) => item.trim()) }));
app.use(express.json({ limit: "100kb" }));
app.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }));

app.get("/api/health", (_req, res) => res.json({ status: "ok", timestamp: new Date().toISOString() }));
app.use("/api/auth", authRouter);
app.use("/api/live", liveRouter);
app.use("/api/matches", matchesRouter);
app.use("/api/matches", engagementRouter);
app.use("/api", (_req, res) => res.status(404).json({ error: "Route not found" }));

app.use(errorHandler);

ensureDemoMatch().catch((error) => console.error("Could not initialize demo match", error));
