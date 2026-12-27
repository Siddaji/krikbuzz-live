import { Router } from "express";
import { env } from "../config/env.js";
import {
  getRealMatchInfo,
  getRealMatchScorecard,
  validateRealMatchId,
} from "../services/cricketdata.js";

export const liveRouter = Router();
export let liveWebSocket: import("../services/websocket.js").LiveWebSocket | null = null;
export function setLiveDataWebSocket(value: import("../services/websocket.js").LiveWebSocket) {
  liveWebSocket = value;
}

liveRouter.get("/status", (_req, res) => {
  res.json({
    configured: Boolean(env.CRICKETDATA_API_KEY?.trim()),
    provider: "CRICKETDATA",
    defaultMatchId: env.CRICKETDATA_LIVE_MATCH_ID?.trim() || null,
    cacheTtlMs: env.CRICKETDATA_CACHE_TTL_MS,
  });
});

liveRouter.get("/matches/:id", async (req, res, next) => {
  try {
    const matchId = validateRealMatchId(typeof req.params.id === "string" ? req.params.id : "");
    const forceRefresh = req.query.refresh === "true";
    const info = await getRealMatchInfo(matchId, forceRefresh);
    liveWebSocket?.broadcastLiveUpdate(matchId, { kind: "match_info", data: info });
    res.json(info);
  } catch (error) {
    next(error);
  }
});

liveRouter.get("/matches/:id/scorecard", async (req, res, next) => {
  try {
    const matchId = validateRealMatchId(typeof req.params.id === "string" ? req.params.id : "");
    const forceRefresh = req.query.refresh === "true";
    const scorecard = await getRealMatchScorecard(matchId, forceRefresh);
    liveWebSocket?.broadcastLiveUpdate(matchId, { kind: "scorecard", data: scorecard });
    res.json(scorecard);
  } catch (error) {
    next(error);
  }
});
