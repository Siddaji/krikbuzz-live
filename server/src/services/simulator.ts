import { ExtraType, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { generateCommentary } from "./ai.js";

export type BallEvent = {
  id: string;
  matchId: string;
  seq: number;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  ballNumber: number;
  batterName: string;
  bowlerName: string;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  extraType: ExtraType;
  dismissalType: string | null;
  commentary: string | null;
  createdAt: Date;
};

export async function ensureDemoMatch() {
  return prisma.match.upsert({
    where: { id: "demo" },
    update: {},
    create: {
      id: "demo",
      title: "India vs Australia - Live Showcase",
      teamA: "India",
      teamB: "Australia",
      battingTeam: "India",
      bowlingTeam: "Australia",
    },
  });
}

export async function scoreOverPredictions(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycleNumber: number,
  innings: number,
  overNumber: number,
  totalRuns: number,
) {
  const bucket = totalRuns <= 5 ? "ZERO_TO_FIVE" : totalRuns <= 10 ? "SIX_TO_TEN" : "ELEVEN_PLUS";
  await tx.overResult.create({
    data: { matchId, cycleNumber, innings, overNumber, totalRuns, bucket },
  });
  const predictions = await tx.prediction.findMany({
    where: { matchId, cycleNumber, innings, overNumber, status: "PENDING" },
  });
  const bucketRank: Record<string, number> = { ZERO_TO_FIVE: 0, SIX_TO_TEN: 1, ELEVEN_PLUS: 2 };
  for (const prediction of predictions) {
    const distance = Math.abs((bucketRank[prediction.bucket] ?? 1) - (bucketRank[bucket] ?? 1));
    await tx.prediction.update({
      where: { id: prediction.id },
      data: { status: "SCORED", points: distance === 0 ? 10 : distance === 1 ? 3 : 0 },
    });
  }
}

export async function simulateDelivery(matchId: string): Promise<BallEvent> {
  const { ball, match } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
    const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });
    const roll = Math.floor(Math.random() * 100);
    let batterRuns = 0;
    let extraRuns = 0;
    let extraType: ExtraType = "NONE";
    let isLegal = true;
    let isWicket = false;
    let dismissalType: string | null = null;

    if (roll < 8) { extraRuns = 1; extraType = "WIDE"; isLegal = false; }
    else if (roll < 12) { extraRuns = 1; extraType = "NO_BALL"; isLegal = false; }
    else if (roll < 18) { isWicket = true; dismissalType = "bowled"; }
    else if (roll < 25) batterRuns = 1;
    else if (roll < 30) batterRuns = 2;
    else if (roll < 32) batterRuns = 3;
    else if (roll < 38) batterRuns = 4;
    else if (roll < 41) batterRuns = 6;

    const overNumber = Math.floor(match.legalBalls / 6) + 1;
    const ballNumber = (match.legalBalls % 6) + 1;
    const seq = match.lastSeq + 1;
    const batters = ["Sharma", "Gill", "Suryakumar", "Kohli"];
    const bowlers = ["Starc", "Cummins", "Hazlewood", "Zampa"];
    const batterName = batters[Math.floor(Math.random() * batters.length)] ?? "Batter";
    const bowlerName = bowlers[Math.floor(Math.random() * bowlers.length)] ?? "Bowler";
    const totalRuns = batterRuns + extraRuns;

    const ball = await tx.ball.create({
      data: {
        matchId,
        seq,
        cycleNumber: match.cycleNumber,
        innings: match.currentInnings,
        overNumber,
        ballNumber,
        batterName,
        bowlerName,
        batterRuns,
        extraRuns,
        totalRuns,
        isLegal,
        isWicket,
        extraType,
        dismissalType,
      },
    });

    const nextLegalBalls = match.legalBalls + (isLegal ? 1 : 0);
    await tx.match.update({
      where: { id: matchId },
      data: {
        totalRuns: match.totalRuns + totalRuns,
        wickets: match.wickets + (isWicket ? 1 : 0),
        legalBalls: nextLegalBalls,
        lastSeq: seq,
      },
    });

    if (isLegal && nextLegalBalls % 6 === 0) {
      const completedOver = await tx.ball.findMany({
        where: { matchId, cycleNumber: match.cycleNumber, innings: match.currentInnings, overNumber },
      });
      const overRuns = completedOver.reduce((sum, item) => sum + item.totalRuns, 0);
      await scoreOverPredictions(tx, matchId, match.cycleNumber, match.currentInnings, overNumber, overRuns);
    }

    return { ball: ball as BallEvent, match };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  void persistBallCommentary(ball, match);
  return ball;
}

async function persistBallCommentary(ball: BallEvent, match: Record<string, unknown>) {
  try {
    const commentaryResult = await generateCommentary(
      ball as unknown as Record<string, unknown>,
      match,
    );
    await prisma.ball.update({
      where: { id: ball.id },
      data: {
        commentary: commentaryResult.text,
        commentarySource: commentaryResult.source,
        commentaryGeneratedAt: new Date(),
      },
    });
  } catch (error) {
    console.error(`Could not generate or save commentary for ball ${ball.id}`, error);
  }
}
