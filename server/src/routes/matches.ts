import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { ensureDemoMatch, simulateDelivery } from "../services/simulator.js";
import { getMatchScorecard } from "../services/scorecard.js";

export const matchesRouter = Router();
export let liveWebSocket: import("../services/websocket.js").LiveWebSocket | null = null;
export function setLiveWebSocket(value: import("../services/websocket.js").LiveWebSocket) { liveWebSocket = value; }

matchesRouter.get("/", async (_req, res, next) => {
  try {
    await ensureDemoMatch();
    const matches = await prisma.match.findMany({ orderBy: { createdAt: "desc" } });
    res.json(matches);
  } catch (error) { next(error); }
});

matchesRouter.get("/:id/scorecard", async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    const scorecard = await getMatchScorecard(matchId);
    res.json(scorecard);
  } catch (error) { next(error); }
});

matchesRouter.get("/:id/balls", async (req, res, next) => {
  try {
    const since = z.coerce.number().int().nonnegative().default(0).parse(req.query.since);
    const match = await prisma.match.findUnique({ where: { id: req.params.id } });
    if (!match) throw new HttpError(404, "Match not found");
    const balls = await prisma.ball.findMany({
      where: { matchId: match.id, seq: { gt: since } },
      orderBy: { seq: "asc" },
    });
    res.json(balls);
  } catch (error) { next(error); }
});

const predictionSchema = z.object({
  bucket: z.enum(["0-5", "6-10", "11+"]),
  overNumber: z.coerce.number().int().positive().optional(),
});

matchesRouter.post("/:id/predictions", requireAuth, async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const body = predictionSchema.parse(req.body);
    const bucket = body.bucket === "0-5" ? "ZERO_TO_FIVE"
      : body.bucket === "6-10" ? "SIX_TO_TEN" : "ELEVEN_PLUS";
    const prediction = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
      const match = await tx.match.findUnique({ where: { id: matchId } });
      if (!match) throw new HttpError(404, "Match not found");
      const activeOver = Math.floor(match.legalBalls / 6) + 1;
      const firstDelivery = await tx.ball.findFirst({
        where: {
          matchId: match.id,
          cycleNumber: match.cycleNumber,
          innings: match.currentInnings,
          overNumber: activeOver,
        },
        select: { id: true },
      });
      const nextUnlockedOver = activeOver + (firstDelivery ? 1 : 0);
      const overNumber = body.overNumber ?? nextUnlockedOver;
      if (overNumber < nextUnlockedOver) throw new HttpError(409, "Prediction window is locked");
      if (overNumber !== nextUnlockedOver) throw new HttpError(400, "Prediction must be for the next unlocked over");

      const key = {
        userId: req.auth!.id,
        matchId: match.id,
        cycleNumber: match.cycleNumber,
        innings: match.currentInnings,
        overNumber,
      };
      const existing = await tx.prediction.findUnique({
        where: { userId_matchId_cycleNumber_innings_overNumber: key },
      });
      if (existing) throw new HttpError(409, "Prediction already submitted for this over");
      return tx.prediction.create({ data: { ...key, bucket } });
    }, { maxWait: 10000, timeout: 15000 }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new HttpError(409, "Prediction already submitted for this over");
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new HttpError(404, "Match not found");
      }
      throw error;
    });
    res.status(201).json(prediction);
  } catch (error) { next(error); }
});

matchesRouter.get("/:id/predictions/me", requireAuth, async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, cycleNumber: true, currentInnings: true, legalBalls: true },
    });
    if (!match) throw new HttpError(404, "Match not found");
    const activeOver = Math.floor(match.legalBalls / 6) + 1;
    const firstDelivery = await prisma.ball.findFirst({
      where: {
        matchId: match.id,
        cycleNumber: match.cycleNumber,
        innings: match.currentInnings,
        overNumber: activeOver,
      },
      select: { id: true },
    });
    const nextUnlockedOver = activeOver + (firstDelivery ? 1 : 0);
    const predictions = await prisma.prediction.findMany({
      where: {
        userId: req.auth!.id,
        matchId: match.id,
        cycleNumber: match.cycleNumber,
        innings: match.currentInnings,
      },
      orderBy: { overNumber: "desc" },
      take: 5,
    });
    res.json({ nextUnlockedOver, predictions });
  } catch (error) { next(error); }
});

matchesRouter.get("/:id/leaderboard", async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) throw new HttpError(404, "Match not found");
    const predictions = await prisma.prediction.groupBy({
      by: ["userId"],
      where: { matchId, status: "SCORED" },
      _sum: { points: true },
      orderBy: { _sum: { points: "desc" } },
    });
    const users = await prisma.user.findMany({ where: { id: { in: predictions.map((item) => item.userId) } }, select: { id: true, name: true } });
    res.json(predictions.map((item, index) => ({
      rank: index + 1,
      userId: item.userId,
      name: users.find((user) => user.id === item.userId)?.name ?? "Fan",
      points: item._sum.points ?? 0,
    })));
  } catch (error) { next(error); }
});

matchesRouter.post("/:id/simulate", requireAuth, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    await ensureDemoMatch();
    const ball = await simulateDelivery(matchId);
    liveWebSocket?.broadcast(ball.matchId, ball.seq, ball);
    res.status(201).json(ball);
  } catch (error) { next(error); }
});
