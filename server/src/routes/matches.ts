import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { ensureDemoMatch, simulateDelivery } from "../services/simulator.js";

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
  bucket: z.enum(["0-5", "6-10", "11+", "ZERO_TO_FIVE", "SIX_TO_TEN", "ELEVEN_PLUS"]),
  overNumber: z.coerce.number().int().positive().optional(),
});

matchesRouter.post("/:id/predictions", requireAuth, async (req, res, next) => {
  try {
    const matchId = typeof req.params.id === "string" ? req.params.id : "";
    const body = predictionSchema.parse(req.body);
    const bucket = body.bucket === "0-5" || body.bucket === "ZERO_TO_FIVE" ? "ZERO_TO_FIVE"
      : body.bucket === "6-10" || body.bucket === "SIX_TO_TEN" ? "SIX_TO_TEN" : "ELEVEN_PLUS";
    const prediction = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
      const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });
      const currentOver = Math.floor(match.legalBalls / 6) + 1;
      const overNumber = body.overNumber ?? currentOver;
      if (overNumber <= match.legalBalls / 6) throw new HttpError(409, "Prediction window is locked");
      if (overNumber > currentOver + 1) throw new HttpError(400, "Prediction must be for the current or upcoming over");
      return tx.prediction.upsert({
        where: {
          userId_matchId_cycleNumber_innings_overNumber: {
            userId: req.auth!.id,
            matchId: match.id,
            cycleNumber: match.cycleNumber,
            innings: match.currentInnings,
            overNumber,
          },
        },
        update: {},
        create: {
          userId: req.auth!.id,
          matchId: match.id,
          cycleNumber: match.cycleNumber,
          innings: match.currentInnings,
          overNumber,
          bucket,
        },
      });
    });
    res.status(201).json(prediction);
  } catch (error) { next(error); }
});

matchesRouter.get("/:id/leaderboard", async (req, res, next) => {
  try {
    const predictions = await prisma.prediction.groupBy({
      by: ["userId"],
      where: { matchId: req.params.id, status: "SCORED" },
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

matchesRouter.post("/:id/simulate", async (req, res, next) => {
  try {
    await ensureDemoMatch();
    const ball = await simulateDelivery(req.params.id);
    liveWebSocket?.broadcast(ball.matchId, ball.seq, ball);
    res.status(201).json(ball);
  } catch (error) { next(error); }
});
