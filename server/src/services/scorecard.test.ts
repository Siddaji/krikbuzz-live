import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../app.js";
import { prisma } from "../config/prisma.js";
import {
  buildInningsScorecard,
  buildScorecard,
  type ScorecardBallInput,
  type ScorecardMatchInput,
} from "./scorecard.js";

function makeBall(overrides: Partial<ScorecardBallInput> & { seq: number }): ScorecardBallInput {
  return {
    cycleNumber: 1,
    innings: 1,
    overNumber: 1,
    ballNumber: 1,
    batterName: "Rohit",
    bowlerName: "Starc",
    batterRuns: 0,
    extraRuns: 0,
    totalRuns: 0,
    isLegal: true,
    isWicket: false,
    extraType: "NONE",
    dismissalType: null,
    ...overrides,
  };
}

const baseMatch: ScorecardMatchInput = {
  id: "score-test",
  title: "India vs Australia",
  teamA: "India",
  teamB: "Australia",
  battingTeam: "India",
  bowlingTeam: "Australia",
  status: "LIVE",
  cycleNumber: 1,
  currentInnings: 1,
};

describe("scorecard calculation service", () => {
  it("calculates batter stats accurately across dot, single, boundary, six, wide, no-ball, bye, leg-bye and dismissal", () => {
    const balls: ScorecardBallInput[] = [
      makeBall({ seq: 1, ballNumber: 1, batterRuns: 0, totalRuns: 0 }), // dot
      makeBall({ seq: 2, ballNumber: 2, batterRuns: 1, totalRuns: 1 }), // single
      makeBall({ seq: 3, ballNumber: 3, batterRuns: 4, totalRuns: 4 }), // four
      makeBall({ seq: 4, ballNumber: 4, batterRuns: 6, totalRuns: 6 }), // six
      makeBall({ seq: 5, ballNumber: 5, batterRuns: 0, extraRuns: 1, totalRuns: 1, isLegal: false, extraType: "WIDE" }), // wide (not ball faced)
      makeBall({ seq: 6, ballNumber: 5, batterRuns: 2, extraRuns: 1, totalRuns: 3, isLegal: false, extraType: "NO_BALL" }), // no-ball (ball faced + 2 batter runs)
      makeBall({ seq: 7, ballNumber: 5, batterRuns: 0, extraRuns: 2, totalRuns: 2, extraType: "BYE" }), // bye (ball faced, 0 batter runs)
      makeBall({ seq: 8, ballNumber: 6, batterRuns: 0, extraRuns: 1, totalRuns: 1, extraType: "LEG_BYE" }), // leg-bye (ball faced, 0 batter runs)
      makeBall({ seq: 9, overNumber: 2, ballNumber: 1, batterName: "Rohit", bowlerName: "Cummins", isWicket: true, dismissalType: "c Carey b Cummins" }),
      makeBall({ seq: 10, overNumber: 2, ballNumber: 2, batterName: "Kohli", bowlerName: "Cummins", batterRuns: 4, totalRuns: 4 }),
      makeBall({ seq: 11, overNumber: 2, ballNumber: 3, batterName: "Kohli", bowlerName: "Cummins", isWicket: true, dismissalType: "retired hurt" }),
    ];

    const innings = buildInningsScorecard(1, balls, {
      battingTeam: "India",
      bowlingTeam: "Australia",
      isLive: true,
    });

    const rohit = innings.batting.find((b) => b.batterName === "Rohit")!;
    // 13 runs (1+4+6+2), 8 balls faced (all except wide)
    expect(rohit).toMatchObject({
      runs: 13,
      balls: 8,
      fours: 1,
      sixes: 1,
      isOut: true,
      dismissal: "c Carey b Cummins",
      strikeRate: 162.5,
    });

    const kohli = innings.batting.find((b) => b.batterName === "Kohli")!;
    expect(kohli).toMatchObject({
      runs: 4,
      balls: 2,
      fours: 1,
      sixes: 0,
      isOut: false,
      dismissal: "retired hurt",
      strikeRate: 200,
    });

    // Extras breakdown & total score consistency
    expect(innings.extras).toEqual({
      byes: 2,
      legByes: 1,
      wides: 1,
      noBalls: 1,
      penalty: 0,
      total: 5,
    });
    const battingTotal = innings.batting.reduce((sum, b) => sum + b.runs, 0);
    expect(battingTotal + innings.extras.total).toBe(innings.totalRuns);
    expect(innings.totalRuns).toBe(22);

    // Retired hurt must not be counted as a wicket or in fall of wickets
    expect(innings.wickets).toBe(1);
    expect(innings.fallOfWickets).toEqual([
      {
        wicketNumber: 1,
        score: 18,
        batterName: "Rohit",
        overNumber: 2,
        ballNumber: 1,
        overDisplay: "1.1",
        dismissal: "c Carey b Cummins",
      },
    ]);
  });

  it("calculates bowler overs, maidens, extras, economy and excludes run-outs from wickets", () => {
    const balls: ScorecardBallInput[] = [
      // Over 1 by Bumrah: true maiden (6 legal balls, 0 runs conceded to bowler incl. a leg-bye)
      makeBall({ seq: 1, overNumber: 1, ballNumber: 1, bowlerName: "Bumrah" }),
      makeBall({ seq: 2, overNumber: 1, ballNumber: 2, bowlerName: "Bumrah" }),
      makeBall({ seq: 3, overNumber: 1, ballNumber: 3, bowlerName: "Bumrah", extraRuns: 1, totalRuns: 1, extraType: "LEG_BYE" }),
      makeBall({ seq: 4, overNumber: 1, ballNumber: 4, bowlerName: "Bumrah" }),
      makeBall({ seq: 5, overNumber: 1, ballNumber: 5, bowlerName: "Bumrah", isWicket: true, dismissalType: "bowled" }),
      makeBall({ seq: 6, overNumber: 1, ballNumber: 6, bowlerName: "Bumrah", isWicket: true, dismissalType: "run out" }),
      // Over 2 by Shami: 4 legal balls + 1 wide + 1 no-ball
      makeBall({ seq: 7, overNumber: 2, ballNumber: 1, bowlerName: "Shami", batterRuns: 4, totalRuns: 4 }),
      makeBall({ seq: 8, overNumber: 2, ballNumber: 2, bowlerName: "Shami", extraRuns: 1, totalRuns: 1, isLegal: false, extraType: "WIDE" }),
      makeBall({ seq: 9, overNumber: 2, ballNumber: 2, bowlerName: "Shami", batterRuns: 1, extraRuns: 1, totalRuns: 2, isLegal: false, extraType: "NO_BALL" }),
      makeBall({ seq: 10, overNumber: 2, ballNumber: 2, bowlerName: "Shami", isWicket: true, dismissalType: "lbw" }),
      makeBall({ seq: 11, overNumber: 2, ballNumber: 3, bowlerName: "Shami", batterRuns: 2, totalRuns: 2 }),
      makeBall({ seq: 12, overNumber: 2, ballNumber: 4, bowlerName: "Shami", batterRuns: 0, extraRuns: 4, totalRuns: 4, extraType: "BYE" }),
    ];

    const innings = buildInningsScorecard(1, balls, {
      battingTeam: "India",
      bowlingTeam: "Australia",
      isLive: true,
    });

    const bumrah = innings.bowling.find((b) => b.bowlerName === "Bumrah")!;
    expect(bumrah).toMatchObject({
      legalBalls: 6,
      overs: "1.0",
      maidens: 1,
      runs: 0,
      wickets: 1, // run-out excluded
      economy: 0,
      wides: 0,
      noBalls: 0,
    });

    const shami = innings.bowling.find((b) => b.bowlerName === "Shami")!;
    // Conceded 4 + 1 (wd) + 2 (nb+1) + 2 = 9 (4 byes excluded) in 4 legal balls -> econ 13.50
    expect(shami).toMatchObject({
      legalBalls: 4,
      overs: "0.4",
      maidens: 0,
      runs: 9,
      wickets: 1,
      economy: 13.5,
      wides: 1,
      noBalls: 1,
    });

    expect(innings.fallOfWickets).toHaveLength(3);
    expect(innings.fallOfWickets[1]?.dismissal).toBe("run out");
    expect(innings.fallOfWickets[2]?.dismissal).toBe("lbw b Shami");
  });

  it("tracks partnerships including the current not-out partnership", () => {
    const balls: ScorecardBallInput[] = [
      makeBall({ seq: 1, overNumber: 1, ballNumber: 1, batterName: "Rohit", batterRuns: 4, totalRuns: 4 }),
      makeBall({ seq: 2, overNumber: 1, ballNumber: 2, batterName: "Gill", batterRuns: 6, totalRuns: 6 }),
      makeBall({ seq: 3, overNumber: 1, ballNumber: 3, batterName: "Gill", isWicket: true, dismissalType: "bowled" }),
      makeBall({ seq: 4, overNumber: 1, ballNumber: 4, batterName: "Kohli", batterRuns: 2, totalRuns: 2 }),
      makeBall({ seq: 5, overNumber: 1, ballNumber: 5, batterName: "Rohit", batterRuns: 1, totalRuns: 1 }),
    ];

    const innings = buildInningsScorecard(1, balls, {
      battingTeam: "India",
      bowlingTeam: "Australia",
      isLive: true,
    });

    expect(innings.partnerships).toHaveLength(2);
    expect(innings.partnerships[0]).toMatchObject({
      wicketNumber: 1,
      runs: 10,
      balls: 3,
      fours: 1,
      sixes: 1,
      isCurrent: false,
    });
    expect(innings.partnerships[1]).toMatchObject({
      wicketNumber: 2,
      runs: 3,
      balls: 2,
      fours: 0,
      sixes: 0,
      isCurrent: true,
    });
    expect(innings.partnerships.reduce((s, p) => s + p.runs, 0)).toBe(innings.totalRuns);
  });

  it("handles empty innings and multiple innings cleanly", () => {
    const empty = buildScorecard(baseMatch, []);
    expect(empty.innings).toHaveLength(1);
    expect(empty.innings[0]).toMatchObject({
      inningsNumber: 1,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runRate: 0,
      isLive: true,
      batting: [],
      bowling: [],
      fallOfWickets: [],
      partnerships: [],
    });

    const multi = buildScorecard(
      { ...baseMatch, currentInnings: 2, battingTeam: "Australia", bowlingTeam: "India" },
      [
        makeBall({ seq: 1, innings: 1, batterName: "Rohit", bowlerName: "Starc", batterRuns: 4, totalRuns: 4 }),
        makeBall({ seq: 2, innings: 2, batterName: "Head", bowlerName: "Bumrah", batterRuns: 6, totalRuns: 6 }),
      ],
    );
    expect(multi.innings).toHaveLength(2);
    expect(multi.innings[0]).toMatchObject({ inningsNumber: 1, isLive: false, totalRuns: 4 });
    expect(multi.innings[1]).toMatchObject({ inningsNumber: 2, isLive: true, totalRuns: 6 });
  });
});

describe("GET /api/matches/:id/scorecard", () => {
  it("returns 200 with structured scorecard data", async () => {
    const findMatch = vi.spyOn(prisma.match, "findUnique").mockResolvedValue(baseMatch as never);
    const findBalls = vi.spyOn(prisma.ball, "findMany").mockResolvedValue([
      makeBall({ seq: 1, batterRuns: 4, totalRuns: 4 }),
    ] as never);
    try {
      const response = await request(app).get("/api/matches/score-test/scorecard");
      expect(response.status).toBe(200);
      expect(response.body.matchId).toBe("score-test");
      expect(response.body.innings[0].totalRuns).toBe(4);
      expect(response.body.innings[0].batting[0].batterName).toBe("Rohit");
    } finally {
      findMatch.mockRestore();
      findBalls.mockRestore();
    }
  });

  it("returns 404 when the match does not exist", async () => {
    const findMatch = vi.spyOn(prisma.match, "findUnique").mockResolvedValue(null);
    try {
      const response = await request(app).get("/api/matches/nonexistent-id/scorecard");
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "Match not found" });
    } finally {
      findMatch.mockRestore();
    }
  });

  it("returns 400 for an invalid match ID", async () => {
    const response = await request(app).get(`/api/matches/${"a".repeat(140)}/scorecard`);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Invalid match ID" });
  });
});
