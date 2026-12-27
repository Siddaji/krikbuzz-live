import { ExtraType, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { HttpError } from "../middleware/errors.js";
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

export const T20_MAX_LEGAL_BALLS = 120;
export const MAX_WICKETS = 10;

export const TEAM_LINEUPS: Record<string, { batters: string[]; bowlers: string[] }> = {
  India: {
    batters: [
      "R. Sharma", "S. Gill", "V. Kohli", "S. Yadav", "R. Pant",
      "H. Pandya", "R. Jadeja", "A. Patel", "J. Bumrah", "M. Shami", "M. Siraj",
    ],
    bowlers: ["J. Bumrah", "M. Shami", "M. Siraj", "H. Pandya", "R. Jadeja", "A. Patel"],
  },
  Australia: {
    batters: [
      "T. Head", "M. Marsh", "S. Smith", "M. Labuschagne", "G. Maxwell",
      "J. Inglis", "A. Carey", "P. Cummins", "M. Starc", "A. Zampa", "J. Hazlewood",
    ],
    bowlers: ["M. Starc", "J. Hazlewood", "P. Cummins", "A. Zampa", "G. Maxwell", "M. Marsh"],
  },
};

const DEFAULT_BATTERS = [
  "Batter 1", "Batter 2", "Batter 3", "Batter 4", "Batter 5",
  "Batter 6", "Batter 7", "Batter 8", "Batter 9", "Batter 10", "Batter 11",
];
const DEFAULT_BOWLERS = ["Bowler 1", "Bowler 2", "Bowler 3", "Bowler 4", "Bowler 5"];

export function getLineup(battingTeam: string, bowlingTeam: string) {
  return {
    battingOrder: TEAM_LINEUPS[battingTeam]?.batters ?? DEFAULT_BATTERS,
    bowlingOrder: TEAM_LINEUPS[bowlingTeam]?.bowlers ?? DEFAULT_BOWLERS,
  };
}

export type CreaseBallInput = {
  seq: number;
  overNumber: number;
  ballNumber: number;
  batterName: string;
  bowlerName: string;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  dismissalType: string | null;
};

export type CreaseState = {
  striker: string;
  nonStriker: string;
  currentBowler: string;
  dismissed: Set<string>;
  nextBatterIndex: number;
  bowlerIndex: number;
};

export function pickNextBowler(bowlingOrder: string[], previousBowler: string | null, startIndex: number): {
  bowler: string;
  nextIndex: number;
} {
  if (bowlingOrder.length === 0) return { bowler: "Bowler", nextIndex: 0 };
  if (bowlingOrder.length === 1) return { bowler: bowlingOrder[0]!, nextIndex: 0 };
  for (let offset = 0; offset < bowlingOrder.length; offset += 1) {
    const idx = (startIndex + offset) % bowlingOrder.length;
    const candidate = bowlingOrder[idx]!;
    if (candidate !== previousBowler) {
      return { bowler: candidate, nextIndex: (idx + 1) % bowlingOrder.length };
    }
  }
  const fallback = bowlingOrder[startIndex % bowlingOrder.length]!;
  return { bowler: fallback, nextIndex: (startIndex + 1) % bowlingOrder.length };
}

export function deriveCreaseState(
  balls: CreaseBallInput[],
  battingOrder: string[],
  bowlingOrder: string[],
): CreaseState {
  const sorted = [...balls].sort((a, b) => a.seq - b.seq);
  let striker = battingOrder[0] ?? "Batter 1";
  let nonStriker = battingOrder[1] ?? "Batter 2";
  let nextBatterIndex = 2;
  const dismissed = new Set<string>();
  let bowlerIndex = 0;
  let currentBowler = bowlingOrder[0] ?? "Bowler 1";
  let lastBowler: string | null = null;

  for (const ball of sorted) {
    const isLineupBall = battingOrder.includes(ball.batterName);
    if (!isLineupBall) continue;

    // Keep track of who bowled this ball
    if (bowlingOrder.includes(ball.bowlerName)) {
      lastBowler = ball.bowlerName;
      currentBowler = ball.bowlerName;
    }

    // Ensure the recorded batter is active if consistent with crease
    if (ball.batterName !== striker && ball.batterName !== nonStriker && !dismissed.has(ball.batterName)) {
      striker = ball.batterName;
    }

    const isRetiredHurt = Boolean(ball.dismissalType?.toLowerCase().includes("retired hurt"));

    // Strike rotation from runs scored on this delivery
    const runningRuns = (ball.extraType === "BYE" || ball.extraType === "LEG_BYE")
      ? ball.extraRuns
      : ball.batterRuns;
    if (runningRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    // Handle dismissal: replace dismissed batter with next unused batter in order
    if (ball.isWicket && !isRetiredHurt) {
      dismissed.add(ball.batterName);
      let replacement: string | null = null;
      while (nextBatterIndex < battingOrder.length) {
        const candidate = battingOrder[nextBatterIndex++]!;
        if (!dismissed.has(candidate) && candidate !== striker && candidate !== nonStriker) {
          replacement = candidate;
          break;
        }
      }
      if (replacement) {
        if (ball.batterName === nonStriker) nonStriker = replacement;
        else striker = replacement;
      }
    }

    // End of over: rotate strike and switch bowler (preventing consecutive overs)
    if (ball.isLegal && ball.ballNumber === 6) {
      [striker, nonStriker] = [nonStriker, striker];
      const next = pickNextBowler(bowlingOrder, lastBowler, bowlerIndex + 1);
      currentBowler = next.bowler;
      bowlerIndex = next.nextIndex;
    }
  }

  return {
    striker,
    nonStriker,
    currentBowler,
    dismissed,
    nextBatterIndex,
    bowlerIndex,
  };
}

export function shouldTransitionInnings(wickets: number, legalBalls: number): boolean {
  return wickets >= MAX_WICKETS || legalBalls >= T20_MAX_LEGAL_BALLS;
}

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
    const currentMatch = await tx.match.findUnique({ where: { id: matchId } });
    if (!currentMatch) throw new HttpError(404, "Match not found");

    // If current innings is already complete (e.g., 10 wickets or 20 overs), advance before bowling
    let match = currentMatch;
    if (shouldTransitionInnings(match.wickets, match.legalBalls)) {
      if (match.currentInnings === 1) {
        match = await tx.match.update({
          where: { id: matchId },
          data: {
            currentInnings: 2,
            battingTeam: match.teamB,
            bowlingTeam: match.teamA,
            totalRuns: 0,
            wickets: 0,
            legalBalls: 0,
          },
        });
      } else {
        match = await tx.match.update({
          where: { id: matchId },
          data: {
            cycleNumber: match.cycleNumber + 1,
            currentInnings: 1,
            battingTeam: match.teamA,
            bowlingTeam: match.teamB,
            totalRuns: 0,
            wickets: 0,
            legalBalls: 0,
          },
        });
      }
    }

    const existingBalls = await tx.ball.findMany({
      where: {
        matchId,
        cycleNumber: match.cycleNumber,
        innings: match.currentInnings,
      },
      orderBy: { seq: "asc" },
      select: {
        seq: true,
        overNumber: true,
        ballNumber: true,
        batterName: true,
        bowlerName: true,
        batterRuns: true,
        extraRuns: true,
        extraType: true,
        isLegal: true,
        isWicket: true,
        dismissalType: true,
      },
    });

    const { battingOrder, bowlingOrder } = getLineup(match.battingTeam, match.bowlingTeam);
    const crease = deriveCreaseState(existingBalls, battingOrder, bowlingOrder);

    const roll = Math.floor(Math.random() * 100);
    let batterRuns = 0;
    let extraRuns = 0;
    let extraType: ExtraType = "NONE";
    let isLegal = true;
    let isWicket = false;
    let dismissalType: string | null = null;
    const fielders = ["Carey", "Smith", "Maxwell", "Labuschagne"];
    const fielderName = fielders[Math.floor(Math.random() * fielders.length)] ?? "Fielder";
    const batterName = crease.striker;
    const bowlerName = crease.currentBowler;

    if (roll < 7) { extraRuns = 1; extraType = "WIDE"; isLegal = false; }
    else if (roll < 10) { extraRuns = 1; extraType = "NO_BALL"; isLegal = false; }
    else if (roll < 12) { extraRuns = 1; extraType = "BYE"; isLegal = true; }
    else if (roll < 14) { extraRuns = 1; extraType = "LEG_BYE"; isLegal = true; }
    else if (roll < 20) {
      isWicket = true;
      const dismissalRoll = Math.floor(Math.random() * 10);
      if (dismissalRoll < 5) dismissalType = `c ${fielderName} b ${bowlerName}`;
      else if (dismissalRoll < 7) dismissalType = "bowled";
      else if (dismissalRoll < 9) dismissalType = "lbw";
      else dismissalType = "run out";
    }
    else if (roll < 27) batterRuns = 1;
    else if (roll < 32) batterRuns = 2;
    else if (roll < 34) batterRuns = 3;
    else if (roll < 40) batterRuns = 4;
    else if (roll < 43) batterRuns = 6;

    const overNumber = Math.floor(match.legalBalls / 6) + 1;
    const ballNumber = (match.legalBalls % 6) + 1;
    const seq = match.lastSeq + 1;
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
    const nextWickets = match.wickets + (isWicket ? 1 : 0);
    const nextTotalRuns = match.totalRuns + totalRuns;

    await tx.match.update({
      where: { id: matchId },
      data: {
        totalRuns: nextTotalRuns,
        wickets: nextWickets,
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
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 15000 });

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
