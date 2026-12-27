import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  updateBall: vi.fn(),
  generateCommentary: vi.fn(),
}));

vi.mock("../config/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
    ball: { update: mocks.updateBall },
  },
}));

vi.mock("./ai.js", () => ({
  generateCommentary: mocks.generateCommentary,
}));

import { simulateDelivery } from "./simulator.js";

describe("simulateDelivery commentary persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("saves generated commentary on the persisted ball after its transaction commits", async () => {
    let committed = false;
    let resolveCommentary!: (commentary: string) => void;
    const commentary = new Promise<string>((resolve) => { resolveCommentary = resolve; });
    const savedBall = {
      id: "persisted-ball-id",
      matchId: "demo",
      seq: 1,
      cycleNumber: 1,
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batterName: "Batter",
      bowlerName: "Bowler",
      batterRuns: 1,
      extraRuns: 0,
      totalRuns: 1,
      isLegal: true,
      isWicket: false,
      extraType: "NONE",
      dismissalType: null,
      commentary: null,
      createdAt: new Date(),
    };
    const match = {
      id: "demo",
      cycleNumber: 1,
      currentInnings: 1,
      legalBalls: 0,
      lastSeq: 0,
      totalRuns: 0,
      wickets: 0,
    };
    const tx = {
      $executeRaw: vi.fn(),
      match: {
        findUnique: vi.fn().mockResolvedValue(match),
        update: vi.fn(),
      },
      ball: {
        create: vi.fn().mockResolvedValue(savedBall),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    mocks.transaction.mockImplementation(async (work: (client: typeof tx) => Promise<unknown>) => {
      const result = await work(tx);
      committed = true;
      return result;
    });
    mocks.generateCommentary.mockReturnValue(commentary.then((text) => ({ text, source: "GEMINI" })));
    mocks.updateBall.mockImplementation(async (args: { where: { id: string }; data: { commentary: string } }) => {
      expect(committed).toBe(true);
      expect(args.where.id).toBe(savedBall.id);
      return { ...savedBall, ...args.data };
    });

    const delivery = await simulateDelivery("demo");

    expect(delivery.id).toBe(savedBall.id);
    expect(mocks.generateCommentary).toHaveBeenCalledOnce();
    expect(mocks.updateBall).not.toHaveBeenCalled();

    resolveCommentary("A crisp single to keep the board moving.");
    await vi.waitFor(() => expect(mocks.updateBall).toHaveBeenCalledOnce());
    expect(mocks.updateBall).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: savedBall.id },
      data: expect.objectContaining({ commentary: "A crisp single to keep the board moving." }),
    }));
  });

  it("keeps the persisted delivery successful when commentary generation fails", async () => {
    const savedBall = {
      id: "persisted-ball-id",
      matchId: "demo",
      seq: 1,
      cycleNumber: 1,
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batterName: "Batter",
      bowlerName: "Bowler",
      batterRuns: 0,
      extraRuns: 0,
      totalRuns: 0,
      isLegal: true,
      isWicket: false,
      extraType: "NONE",
      dismissalType: null,
      commentary: null,
      createdAt: new Date(),
    };
    const tx = {
      $executeRaw: vi.fn(),
      match: {
        findUnique: vi.fn().mockResolvedValue({
          id: "demo", cycleNumber: 1, currentInnings: 1, legalBalls: 0,
          lastSeq: 0, totalRuns: 0, wickets: 0,
        }),
        update: vi.fn(),
      },
      ball: { create: vi.fn().mockResolvedValue(savedBall), findMany: vi.fn().mockResolvedValue([]) },
    };
    mocks.transaction.mockImplementation(async (work: (client: typeof tx) => Promise<unknown>) => work(tx));
    mocks.generateCommentary.mockRejectedValue(new Error("Gemini unavailable"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(simulateDelivery("demo")).resolves.toMatchObject({ id: savedBall.id });
    await vi.waitFor(() => expect(errorLog).toHaveBeenCalledOnce());
    expect(mocks.updateBall).not.toHaveBeenCalled();
    errorLog.mockRestore();
  });
});
