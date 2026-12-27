import type { ExtraType } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { HttpError } from "../middleware/errors.js";

export type ScorecardBallInput = {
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
};

export type ScorecardMatchInput = {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  battingTeam: string;
  bowlingTeam: string;
  status: string;
  cycleNumber: number;
  currentInnings: number;
};

export type BatterScorecard = {
  batterName: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string;
};

export type BowlerScorecard = {
  bowlerName: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
};

export type ExtrasBreakdown = {
  byes: number;
  legByes: number;
  wides: number;
  noBalls: number;
  penalty: number;
  total: number;
};

export type FallOfWicket = {
  wicketNumber: number;
  score: number;
  batterName: string;
  overNumber: number;
  ballNumber: number;
  overDisplay: string;
  dismissal: string;
};

export type PartnershipContribution = {
  batterName: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
};

export type Partnership = {
  wicketNumber: number;
  batters: string[];
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isCurrent: boolean;
  contributions: PartnershipContribution[];
};

export type InningsScorecard = {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  isLive: boolean;
  extras: ExtrasBreakdown;
  batting: BatterScorecard[];
  bowling: BowlerScorecard[];
  fallOfWickets: FallOfWicket[];
  partnerships: Partnership[];
};

export type ScorecardResponse = {
  matchId: string;
  title: string;
  teamA: string;
  teamB: string;
  status: string;
  currentInnings: number;
  innings: InningsScorecard[];
};

const NON_BOWLER_DISMISSALS = [
  "run out",
  "run_out",
  "retired hurt",
  "retired out",
  "obstructing the field",
  "timed out",
  "handled the ball",
  "hit the ball twice",
];

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function isNonBowlerDismissal(dismissalType: string | null): boolean {
  if (!dismissalType) return false;
  const lower = dismissalType.toLowerCase();
  return NON_BOWLER_DISMISSALS.some((token) => lower.includes(token));
}

function isRetiredHurt(dismissalType: string | null): boolean {
  if (!dismissalType) return false;
  return dismissalType.toLowerCase().includes("retired hurt");
}

function formatDismissal(dismissalType: string | null, bowlerName: string): string {
  if (!dismissalType) return `b ${bowlerName}`;
  const trimmed = dismissalType.trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes(" b ") || lower.startsWith("c ") || lower.startsWith("lbw ") || lower.startsWith("st ")) {
    return trimmed;
  }
  if (lower === "bowled") return `b ${bowlerName}`;
  if (lower === "caught") return `c & b ${bowlerName}`;
  if (lower === "lbw") return `lbw b ${bowlerName}`;
  if (lower === "stumped") return `st b ${bowlerName}`;
  if (lower === "hit wicket") return `hit wicket b ${bowlerName}`;
  if (lower.includes("run out") || lower.includes("run_out")) return "run out";
  if (lower.includes("retired hurt")) return "retired hurt";
  if (lower.includes("retired out")) return "retired out";
  if (isNonBowlerDismissal(trimmed)) return trimmed;
  return `${trimmed} b ${bowlerName}`;
}

function formatWicketOver(overNumber: number, ballNumber: number, isLegal: boolean): string {
  const completedOvers = Math.max(0, overNumber - 1);
  const ballInOver = isLegal ? ballNumber : Math.max(0, ballNumber - 1);
  return `${completedOvers}.${ballInOver}`;
}

export function buildInningsScorecard(
  inningsNumber: number,
  balls: ScorecardBallInput[],
  meta: { battingTeam: string; bowlingTeam: string; isLive: boolean },
): InningsScorecard {
  const sorted = [...balls].sort((a, b) => a.seq - b.seq);

  const battersMap = new Map<string, {
    batterName: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    isOut: boolean;
    dismissal: string;
  }>();
  const bowlersMap = new Map<string, {
    bowlerName: string;
    legalBalls: number;
    runs: number;
    wickets: number;
    wides: number;
    noBalls: number;
  }>();
  const bowlerOvers = new Map<string, { bowlerName: string; legalBalls: number; runs: number }>();

  const extras: ExtrasBreakdown = {
    byes: 0,
    legByes: 0,
    wides: 0,
    noBalls: 0,
    penalty: 0,
    total: 0,
  };
  const fallOfWickets: FallOfWicket[] = [];
  const partnerships: Partnership[] = [];

  type MutablePartnership = {
    wicketNumber: number;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    contributions: Map<string, PartnershipContribution>;
  };

  let currentPartnership: MutablePartnership | null = null;
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;

  function ensureBatter(name: string) {
    let entry = battersMap.get(name);
    if (!entry) {
      entry = { batterName: name, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: "not out" };
      battersMap.set(name, entry);
    }
    return entry;
  }

  function ensureBowler(name: string) {
    let entry = bowlersMap.get(name);
    if (!entry) {
      entry = { bowlerName: name, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 };
      bowlersMap.set(name, entry);
    }
    return entry;
  }

  function finalizePartnership(isCurrent: boolean) {
    if (!currentPartnership) return;
    if (currentPartnership.balls === 0 && currentPartnership.runs === 0 && !isCurrent) return;
    const contributions = Array.from(currentPartnership.contributions.values());
    const topBatters = [...contributions]
      .sort((a, b) => b.runs - a.runs || b.balls - a.balls)
      .slice(0, 2)
      .map((item) => item.batterName);
    partnerships.push({
      wicketNumber: currentPartnership.wicketNumber,
      batters: topBatters,
      runs: currentPartnership.runs,
      balls: currentPartnership.balls,
      fours: currentPartnership.fours,
      sixes: currentPartnership.sixes,
      isCurrent,
      contributions,
    });
  }

  for (const ball of sorted) {
    const batter = ensureBatter(ball.batterName);
    const bowler = ensureBowler(ball.bowlerName);

    totalRuns += ball.totalRuns;
    if (ball.isLegal) legalBalls += 1;

    // Extras breakdown
    if (ball.extraType === "WIDE") extras.wides += ball.extraRuns;
    else if (ball.extraType === "NO_BALL") extras.noBalls += ball.extraRuns;
    else if (ball.extraType === "BYE") extras.byes += ball.extraRuns;
    else if (ball.extraType === "LEG_BYE") extras.legByes += ball.extraRuns;
    extras.total += ball.extraRuns;

    // Batting stats
    // Wides do not count as balls faced; no-balls, byes, leg-byes and legal balls do.
    const countsAsBallFaced = ball.extraType !== "WIDE";
    if (countsAsBallFaced) {
      batter.balls += 1;
    }
    // Byes/leg-byes do not count as batter runs (batterRuns should already be 0 for them, guard explicitly).
    const batterRunDelta = (ball.extraType === "BYE" || ball.extraType === "LEG_BYE") ? 0 : ball.batterRuns;
    batter.runs += batterRunDelta;
    if (batterRunDelta === 4) batter.fours += 1;
    if (batterRunDelta === 6) batter.sixes += 1;

    // Bowling stats
    if (ball.isLegal) bowler.legalBalls += 1;
    if (ball.extraType === "WIDE") bowler.wides += 1;
    if (ball.extraType === "NO_BALL") bowler.noBalls += 1;
    const bowlerConceded = (ball.extraType === "BYE" || ball.extraType === "LEG_BYE") ? 0 : ball.totalRuns;
    bowler.runs += bowlerConceded;

    const overKey = `${ball.overNumber}:${ball.bowlerName}`;
    let overEntry = bowlerOvers.get(overKey);
    if (!overEntry) {
      overEntry = { bowlerName: ball.bowlerName, legalBalls: 0, runs: 0 };
      bowlerOvers.set(overKey, overEntry);
    }
    if (ball.isLegal) overEntry.legalBalls += 1;
    overEntry.runs += bowlerConceded;

    // Partnerships
    if (!currentPartnership) {
      currentPartnership = {
        wicketNumber: wickets + 1,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        contributions: new Map(),
      };
    }
    currentPartnership.runs += ball.totalRuns;
    if (countsAsBallFaced) currentPartnership.balls += 1;
    if (batterRunDelta === 4) currentPartnership.fours += 1;
    if (batterRunDelta === 6) currentPartnership.sixes += 1;

    let contrib = currentPartnership.contributions.get(ball.batterName);
    if (!contrib) {
      contrib = { batterName: ball.batterName, runs: 0, balls: 0, fours: 0, sixes: 0 };
      currentPartnership.contributions.set(ball.batterName, contrib);
    }
    contrib.runs += batterRunDelta;
    if (countsAsBallFaced) contrib.balls += 1;
    if (batterRunDelta === 4) contrib.fours += 1;
    if (batterRunDelta === 6) contrib.sixes += 1;

    // Wickets & fall of wickets
    if (ball.isWicket) {
      const dismissalText = formatDismissal(ball.dismissalType, ball.bowlerName);
      if (isRetiredHurt(ball.dismissalType)) {
        batter.dismissal = dismissalText;
      } else {
        wickets += 1;
        batter.isOut = true;
        batter.dismissal = dismissalText;
        if (!isNonBowlerDismissal(ball.dismissalType)) {
          bowler.wickets += 1;
        }
        fallOfWickets.push({
          wicketNumber: wickets,
          score: totalRuns,
          batterName: ball.batterName,
          overNumber: ball.overNumber,
          ballNumber: ball.ballNumber,
          overDisplay: formatWicketOver(ball.overNumber, ball.ballNumber, ball.isLegal),
          dismissal: dismissalText,
        });
        finalizePartnership(false);
        currentPartnership = null;
      }
    }
  }

  if (currentPartnership) {
    finalizePartnership(meta.isLive);
  }

  // Maidens: completed over (6 legal balls) with 0 runs conceded by the bowler
  const maidensByBowler = new Map<string, number>();
  for (const over of bowlerOvers.values()) {
    if (over.legalBalls === 6 && over.runs === 0) {
      maidensByBowler.set(over.bowlerName, (maidensByBowler.get(over.bowlerName) ?? 0) + 1);
    }
  }

  const batting: BatterScorecard[] = Array.from(battersMap.values()).map((batter) => ({
    ...batter,
    strikeRate: batter.balls === 0 ? 0 : Number(((batter.runs * 100) / batter.balls).toFixed(2)),
  }));

  const bowling: BowlerScorecard[] = Array.from(bowlersMap.values()).map((bowler) => ({
    ...bowler,
    overs: formatOvers(bowler.legalBalls),
    maidens: maidensByBowler.get(bowler.bowlerName) ?? 0,
    economy: bowler.legalBalls === 0 ? 0 : Number(((bowler.runs * 6) / bowler.legalBalls).toFixed(2)),
  }));

  const runRate = legalBalls === 0 ? 0 : Number(((totalRuns * 6) / legalBalls).toFixed(2));

  return {
    inningsNumber,
    battingTeam: meta.battingTeam,
    bowlingTeam: meta.bowlingTeam,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate,
    isLive: meta.isLive,
    extras,
    batting,
    bowling,
    fallOfWickets,
    partnerships,
  };
}

export function buildScorecard(match: ScorecardMatchInput, balls: ScorecardBallInput[]): ScorecardResponse {
  const cycleBalls = balls.filter((ball) => ball.cycleNumber === match.cycleNumber);
  const byInnings = new Map<number, ScorecardBallInput[]>();

  for (const ball of cycleBalls) {
    const list = byInnings.get(ball.innings) ?? [];
    list.push(ball);
    byInnings.set(ball.innings, list);
  }

  if (!byInnings.has(match.currentInnings)) {
    byInnings.set(match.currentInnings, []);
  }

  const inningsNumbers = Array.from(byInnings.keys()).sort((a, b) => a - b);
  const innings: InningsScorecard[] = inningsNumbers.map((inningsNumber) => {
    const isCurrent = inningsNumber === match.currentInnings;
    const isEven = inningsNumber % 2 === 0;
    const battingTeam = isCurrent
      ? match.battingTeam
      : isEven
        ? match.bowlingTeam
        : match.teamA;
    const bowlingTeam = isCurrent
      ? match.bowlingTeam
      : isEven
        ? match.battingTeam
        : match.teamB;

    return buildInningsScorecard(inningsNumber, byInnings.get(inningsNumber) ?? [], {
      battingTeam,
      bowlingTeam,
      isLive: match.status === "LIVE" && isCurrent,
    });
  });

  return {
    matchId: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    currentInnings: match.currentInnings,
    innings,
  };
}

export async function getMatchScorecard(matchId: string): Promise<ScorecardResponse> {
  if (!matchId || matchId.length > 128) {
    throw new HttpError(400, "Invalid match ID");
  }
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      title: true,
      teamA: true,
      teamB: true,
      battingTeam: true,
      bowlingTeam: true,
      status: true,
      cycleNumber: true,
      currentInnings: true,
    },
  });
  if (!match) throw new HttpError(404, "Match not found");

  const balls = await prisma.ball.findMany({
    where: { matchId: match.id, cycleNumber: match.cycleNumber },
    orderBy: { seq: "asc" },
    select: {
      seq: true,
      cycleNumber: true,
      innings: true,
      overNumber: true,
      ballNumber: true,
      batterName: true,
      bowlerName: true,
      batterRuns: true,
      extraRuns: true,
      totalRuns: true,
      isLegal: true,
      isWicket: true,
      extraType: true,
      dismissalType: true,
    },
  });

  return buildScorecard(match, balls);
}
