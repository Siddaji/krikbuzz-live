import { describe, expect, it } from "vitest";
import {
  deriveCreaseState,
  getLineup,
  MAX_WICKETS,
  shouldTransitionInnings,
  T20_MAX_LEGAL_BALLS,
  type CreaseBallInput,
} from "./simulator.js";
import { buildInningsScorecard, type ScorecardBallInput } from "./scorecard.js";

function ball(overrides: Partial<CreaseBallInput> & { seq: number }): CreaseBallInput {
  return {
    overNumber: 1,
    ballNumber: 1,
    batterName: "R. Sharma",
    bowlerName: "M. Starc",
    batterRuns: 0,
    extraRuns: 0,
    extraType: "NONE",
    isLegal: true,
    isWicket: false,
    dismissalType: null,
    ...overrides,
  };
}

describe("simulator crease realism", () => {
  const { battingOrder, bowlingOrder } = getLineup("India", "Australia");

  it("starts with the first two batters and rotates strike on odd runs only", () => {
    const initial = deriveCreaseState([], battingOrder, bowlingOrder);
    expect(initial.striker).toBe("R. Sharma");
    expect(initial.nonStriker).toBe("S. Gill");
    expect(initial.currentBowler).toBe("M. Starc");

    // Odd batter run rotates strike
    const afterSingle = deriveCreaseState(
      [ball({ seq: 1, ballNumber: 1, batterName: "R. Sharma", batterRuns: 1 })],
      battingOrder,
      bowlingOrder,
    );
    expect(afterSingle.striker).toBe("S. Gill");
    expect(afterSingle.nonStriker).toBe("R. Sharma");

    // Even batter run keeps strike
    const afterFour = deriveCreaseState(
      [
        ball({ seq: 1, ballNumber: 1, batterName: "R. Sharma", batterRuns: 1 }),
        ball({ seq: 2, ballNumber: 2, batterName: "S. Gill", batterRuns: 4 }),
      ],
      battingOrder,
      bowlingOrder,
    );
    expect(afterFour.striker).toBe("S. Gill");
    expect(afterFour.nonStriker).toBe("R. Sharma");

    // Odd leg-bye rotates strike
    const afterLegBye = deriveCreaseState(
      [
        ball({ seq: 1, ballNumber: 1, batterName: "R. Sharma", batterRuns: 1 }),
        ball({ seq: 2, ballNumber: 2, batterName: "S. Gill", batterRuns: 0, extraRuns: 1, extraType: "LEG_BYE" }),
      ],
      battingOrder,
      bowlingOrder,
    );
    expect(afterLegBye.striker).toBe("R. Sharma");
    expect(afterLegBye.nonStriker).toBe("S. Gill");
  });

  it("replaces dismissed batter in batting order and never returns dismissed batters", () => {
    const history: CreaseBallInput[] = [
      ball({ seq: 1, ballNumber: 1, batterName: "R. Sharma", isWicket: true, dismissalType: "bowled" }),
      ball({ seq: 2, ballNumber: 2, batterName: "V. Kohli", batterRuns: 1 }),
      ball({ seq: 3, ballNumber: 3, batterName: "S. Gill", isWicket: true, dismissalType: "c Carey b M. Starc" }),
    ];

    const state = deriveCreaseState(history, battingOrder, bowlingOrder);
    expect(state.dismissed.has("R. Sharma")).toBe(true);
    expect(state.dismissed.has("S. Gill")).toBe(true);
    expect(state.striker).toBe("S. Yadav");
    expect(state.nonStriker).toBe("V. Kohli");
    expect(state.dismissed.has(state.striker)).toBe(false);
    expect(state.dismissed.has(state.nonStriker)).toBe(false);
  });

  it("rotates strike and switches bowler at over completion (never consecutive overs)", () => {
    const over1: CreaseBallInput[] = [
      ball({ seq: 1, overNumber: 1, ballNumber: 1, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 0 }),
      ball({ seq: 2, overNumber: 1, ballNumber: 2, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 0 }),
      ball({ seq: 3, overNumber: 1, ballNumber: 3, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 0 }),
      ball({ seq: 4, overNumber: 1, ballNumber: 4, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 0 }),
      ball({ seq: 5, overNumber: 1, ballNumber: 5, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 0 }),
      ball({ seq: 6, overNumber: 1, ballNumber: 6, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 0 }),
    ];

    const afterOver1 = deriveCreaseState(over1, battingOrder, bowlingOrder);
    expect(afterOver1.striker).toBe("S. Gill");
    expect(afterOver1.nonStriker).toBe("R. Sharma");
    expect(afterOver1.currentBowler).not.toBe("M. Starc");
  });

  it("triggers innings transition at 10 wickets or 120 legal balls", () => {
    expect(shouldTransitionInnings(9, 119)).toBe(false);
    expect(shouldTransitionInnings(MAX_WICKETS, 10)).toBe(true);
    expect(shouldTransitionInnings(3, T20_MAX_LEGAL_BALLS)).toBe(true);
  });

  it("produces exact 2-batter partnerships and consistent batting/bowling/extras totals", () => {
    const deliveries: ScorecardBallInput[] = [
      { seq: 1, cycleNumber: 1, innings: 1, overNumber: 1, ballNumber: 1, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 4, extraRuns: 0, totalRuns: 4, isLegal: true, isWicket: false, extraType: "NONE", dismissalType: null },
      { seq: 2, cycleNumber: 1, innings: 1, overNumber: 1, ballNumber: 2, batterName: "R. Sharma", bowlerName: "M. Starc", batterRuns: 1, extraRuns: 0, totalRuns: 1, isLegal: true, isWicket: false, extraType: "NONE", dismissalType: null },
      { seq: 3, cycleNumber: 1, innings: 1, overNumber: 1, ballNumber: 3, batterName: "S. Gill", bowlerName: "M. Starc", batterRuns: 0, extraRuns: 1, totalRuns: 1, isLegal: false, isWicket: false, extraType: "WIDE", dismissalType: null },
      { seq: 4, cycleNumber: 1, innings: 1, overNumber: 1, ballNumber: 3, batterName: "S. Gill", bowlerName: "M. Starc", batterRuns: 0, extraRuns: 0, totalRuns: 0, isLegal: true, isWicket: true, extraType: "NONE", dismissalType: "bowled" },
      { seq: 5, cycleNumber: 1, innings: 1, overNumber: 1, ballNumber: 4, batterName: "V. Kohli", bowlerName: "M. Starc", batterRuns: 6, extraRuns: 0, totalRuns: 6, isLegal: true, isWicket: false, extraType: "NONE", dismissalType: null },
    ];

    const innings = buildInningsScorecard(1, deliveries, {
      battingTeam: "India",
      bowlingTeam: "Australia",
      isLive: true,
    });

    // Every partnership has at most 2 batters
    for (const p of innings.partnerships) {
      expect(p.contributions.length).toBeLessThanOrEqual(2);
      expect(p.batters.length).toBeLessThanOrEqual(2);
    }
    expect(innings.batting.reduce((s, b) => s + b.runs, 0) + innings.extras.total).toBe(innings.totalRuns);
    expect(innings.partnerships.reduce((s, p) => s + p.runs, 0)).toBe(innings.totalRuns);
  });
});
