import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { answerMatchQuestion, moderateChat } from "../services/ai.js";

export const engagementRouter = Router();
export let liveWebSocket: import("../services/websocket.js").LiveWebSocket | null = null;
export function setEngagementWebSocket(value: import("../services/websocket.js").LiveWebSocket) { liveWebSocket = value; }
const messageSchema = z.object({ text: z.string().trim().min(1).max(500) });

const userWindows = new Map<string, number[]>();

engagementRouter.post("/:id/chat", requireAuth, async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const body = messageSchema.parse(req.body);
    const now = Date.now();
    const timestamps = (userWindows.get(req.auth!.id) ?? []).filter((time) => now - time < 10_000);
    if (timestamps.length >= 5) {
      return res.status(429).json({ error: "Please wait before sending another message" });
    }
    timestamps.push(now);
    userWindows.set(req.auth!.id, timestamps);

    const moderation = await moderateChat(body.text);
    if (!moderation.allowed) throw new HttpError(422, moderation.reason);
    const message = await prisma.chatMessage.create({
      data: { matchId, userId: req.auth!.id, text: body.text },
      include: { user: { select: { id: true, name: true } } },
    });
    liveWebSocket?.broadcastChat(matchId, message);
    res.status(201).json(message);
  } catch (error) { next(error); }
});

engagementRouter.post("/:id/ask", async (req, res, next) => {
  try {
    const body = z.object({ question: z.string().trim().min(3).max(500) }).parse(req.body);
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: {
        balls: { orderBy: { seq: "desc" }, take: 12 },
        overResults: { orderBy: { overNumber: "desc" }, take: 5 },
      },
    });
    if (!match) throw new HttpError(404, "Match not found");
    const answer = await answerMatchQuestion(body.question, {
      match: {
        id: match.id,
        title: match.title,
        battingTeam: match.battingTeam,
        bowlingTeam: match.bowlingTeam,
        totalRuns: match.totalRuns,
        wickets: match.wickets,
        legalBalls: match.legalBalls,
        status: match.status,
      },
      recentBalls: match.balls,
      overResults: match.overResults,
    });
    res.json({ answer });
  } catch (error) { next(error); }
});
