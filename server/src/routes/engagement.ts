import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { answerMatchQuestionWithSource, moderateChat } from "../services/ai.js";

export const engagementRouter = Router();
export let liveWebSocket: import("../services/websocket.js").LiveWebSocket | null = null;
export function setEngagementWebSocket(value: import("../services/websocket.js").LiveWebSocket) { liveWebSocket = value; }
const messageSchema = z.object({ text: z.string().trim().min(1).max(500) }).strict();
const acceptedChatWindows = new Map<string, { startedAt: number; count: number }>();
const chatQueues = new Map<string, Promise<void>>();

engagementRouter.post("/:id/chat", requireAuth, async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const body = messageSchema.parse(req.body);
    const now = Date.now();
    const action = async () => {
      const current = acceptedChatWindows.get(req.auth!.id);
      const window = current && now - current.startedAt < 10_000
        ? current
        : { startedAt: now, count: 0 };
      if (window.count >= 5) {
        acceptedChatWindows.set(req.auth!.id, window);
        throw new HttpError(429, "Please wait before sending another message");
      }
      const reservedWindow = { startedAt: window.startedAt, count: window.count + 1 };
      acceptedChatWindows.set(req.auth!.id, reservedWindow);

      const moderation = await moderateChat(body.text);
      if (!moderation.allowed) {
        acceptedChatWindows.set(req.auth!.id, { startedAt: window.startedAt, count: window.count });
        throw new HttpError(422, moderation.reason);
      }
      const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
      if (!match) {
        acceptedChatWindows.set(req.auth!.id, { startedAt: window.startedAt, count: window.count });
        throw new HttpError(404, "Match not found");
      }
      let message;
      try {
        message = await prisma.chatMessage.create({
          data: { matchId, userId: req.auth!.id, text: body.text },
          include: { user: { select: { id: true, name: true } } },
        });
      } catch (error) {
        acceptedChatWindows.set(req.auth!.id, { startedAt: window.startedAt, count: window.count });
        throw error;
      }
      liveWebSocket?.broadcastChat(matchId, message);
      res.status(201).json(message);
    };
    const previous = chatQueues.get(req.auth!.id) ?? Promise.resolve();
    const queued = previous.catch(() => undefined).then(action);
    chatQueues.set(req.auth!.id, queued.then(() => undefined, () => undefined));
    await queued;
  } catch (error) { next(error); }
});

engagementRouter.post("/:id/ask", async (req, res, next) => {
  try {
    const body = z.object({ question: z.string().trim().min(3).max(500) }).strict().parse(req.body);
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: {
        balls: { orderBy: { seq: "desc" }, take: 12 },
        overResults: { orderBy: { overNumber: "desc" }, take: 5 },
      },
    });
    if (!match) throw new HttpError(404, "Match not found");
    const ballStats = await prisma.ball.groupBy({
      by: ["batterName"],
      where: { matchId, isLegal: true },
      _sum: { batterRuns: true },
      orderBy: { _sum: { batterRuns: "desc" } },
    });
    const topScorer = ballStats[0];
    const topScorerName = topScorer?.batterName ?? null;
    const topScorerRuns = topScorer?._sum.batterRuns ?? 0;
    const boundaryCount = await prisma.ball.count({
      where: { matchId, OR: [{ batterRuns: 4 }, { batterRuns: 6 }] },
    });
    const fours = await prisma.ball.count({ where: { matchId, batterRuns: 4 } });
    const sixes = await prisma.ball.count({ where: { matchId, batterRuns: 6 } });
    const runRate = match.legalBalls === 0 ? 0 : Number(((match.totalRuns * 6) / match.legalBalls).toFixed(2));
    const question = body.question.toLowerCase();
    let deterministic: string | null = null;
    if (/top scorer|highest scorer|leading scorer|most runs/.test(question)) {
      deterministic = topScorerName
        ? `${topScorerName} is the top scorer with ${topScorerRuns} runs.`
        : "There is no batter scoring data available for this match.";
    } else if (/total runs|score|how many runs/.test(question) && !/boundary|fours|sixes|boundary/.test(question)) {
      deterministic = `${match.battingTeam} have scored ${match.totalRuns} runs.`;
    } else if (/wicket/.test(question)) {
      deterministic = `${match.wickets} wicket${match.wickets === 1 ? "" : "s"} have fallen.`;
    } else if (/run rate|rate/.test(question)) {
      deterministic = `The current run rate is ${runRate.toFixed(2)}.`;
    } else if (/boundary|boundaries/.test(question)) {
      deterministic = `There have been ${fours} fours and ${sixes} sixes, for ${boundaryCount} boundaries.`;
    } else if (/recent|latest|last delivery|last ball/.test(question)) {
      const recent = match.balls[0];
      deterministic = recent
        ? `The latest delivery was by ${recent.bowlerName} to ${recent.batterName}: ${recent.totalRuns} run${recent.totalRuns === 1 ? "" : "s"}${recent.isWicket ? ", and it was a wicket" : ""}.`
        : "There are no recent deliveries available.";
    }

    if (!deterministic) {
      res.json({ answer: "I cannot answer that from the available match data." });
      return;
    }

    const aiResult = await answerMatchQuestionWithSource(body.question, {
      deterministicAnswer: deterministic,
      match: { totalRuns: match.totalRuns, wickets: match.wickets, legalBalls: match.legalBalls, runRate },
      topScorer: topScorerName ? { name: topScorerName, runs: topScorerRuns } : null,
      boundaries: { fours, sixes, total: boundaryCount },
      recentDeliveries: match.balls,
    });
    res.json({ answer: aiResult.answer });
  } catch (error) { next(error); }
});

engagementRouter.get("/:id/chat", async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) throw new HttpError(404, "Match not found");
    const messages = await prisma.chatMessage.findMany({
      where: { matchId },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.json(messages.reverse());
  } catch (error) { next(error); }
});
