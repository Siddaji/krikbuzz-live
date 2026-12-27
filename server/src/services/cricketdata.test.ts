import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../app.js";
import { env } from "../config/env.js";
import {
  clearCricketDataCache,
  getRealMatchInfo,
  getRealMatchScorecard,
  normalizeMatchInfo,
  normalizeMatchScorecard,
  oversToLegalBalls,
} from "./cricketdata.js";

const indiaSlMatchInfo = {
  id: "f39855ec-4746-4f00-9de8-f6623a4ee5e6",
  name: "India vs Sri Lanka, 3rd T20I, Sri Lanka tour of India, 2026",
  matchType: "t20",
  status: "India opt to bat",
  venue: "Maharashtra Cricket Association Stadium, Pune",
  date: "2026-12-27",
  dateTimeGMT: "2026-12-27T13:30:00",
  teams: ["India", "Sri Lanka"],
  teamInfo: [
    { name: "India", shortname: "IND", img: "https://g.cricapi.com/iapi/31.webp" },
    { name: "Sri Lanka", shortname: "SL", img: "https://g.cricapi.com/iapi/4191.webp" },
  ],
  score: [{ r: 148, w: 3, o: 11, inning: "india Inning 1" }],
  tossWinner: "india",
  tossChoice: "bat",
  series_id: "f0606c40-1204-4b50-9f40-bad18975c8ba",
  fantasyEnabled: true,
  bbbEnabled: false,
  hasSquad: false,
  matchStarted: true,
  matchEnded: false,
};

const indiaSlScorecard = {
  ...indiaSlMatchInfo,
  scorecard: [
    {
      inning: "India Inning 1",
      batting: [
        { batsman: { name: "R. Sharma" }, "dismissal-text": "c Mendis b Hasaranga", r: 45, b: 28, "4s": 5, "6s": 2 },
        { batsman: { name: "S. Yadav" }, "dismissal-text": "not out", r: 62, b: 30, "4s": 6, "6s": 4, sr: 206.67 },
      ],
      bowling: [
        { bowler: { name: "W. Hasaranga" }, o: 3.4, m: 0, r: 34, w: 1, nb: 1, wd: 2 },
      ],
      extras: { b: 1, lb: 2, w: 5, nb: 1, p: 0, r: 9 },
      totals: { R: 148, O: 11, W: 3 },
    },
  ],
};

describe("CricketData provider adapter", () => {
  const originalKey = env.CRICKETDATA_API_KEY;

  beforeEach(() => {
    clearCricketDataCache();
    env.CRICKETDATA_API_KEY = "test-secret-api-key-12345";
  });

  afterEach(() => {
    env.CRICKETDATA_API_KEY = originalKey;
    vi.restoreAllMocks();
  });

  it("converts overs to exact legal balls", () => {
    expect(oversToLegalBalls(0)).toBe(0);
    expect(oversToLegalBalls(3.4)).toBe(22);
    expect(oversToLegalBalls(11)).toBe(66);
    expect(oversToLegalBalls(19.5)).toBe(119);
  });

  it("normalizes CricketData match_info response accurately", () => {
    const normalized = normalizeMatchInfo(indiaSlMatchInfo, new Date("2026-12-27T14:00:00Z"));
    expect(normalized).toMatchObject({
      source: "REAL",
      provider: "CRICKETDATA",
      id: "f39855ec-4746-4f00-9de8-f6623a4ee5e6",
      status: "LIVE",
      teamA: "India",
      teamB: "Sri Lanka",
      fantasyEnabled: true,
      bbbEnabled: false,
      hasSquad: false,
      stale: false,
    });
    expect(normalized.scores[0]).toEqual({
      runs: 148,
      wickets: 3,
      overs: "11.0",
      inning: "india Inning 1",
    });
  });

  it("normalizes CricketData match_scorecard and derives missing strikeRate/economy", () => {
    const sc = normalizeMatchScorecard(indiaSlScorecard, new Date("2026-12-27T14:00:00Z"));
    expect(sc.source).toBe("REAL");
    expect(sc.bbbEnabled).toBe(false);
    expect(sc.innings).toHaveLength(1);
    const inn = sc.innings[0]!;
    expect(inn.batting[0]).toMatchObject({
      batterName: "R. Sharma",
      runs: 45,
      balls: 28,
      strikeRate: 160.71,
      isOut: true,
    });
    expect(inn.batting[1]).toMatchObject({
      batterName: "S. Yadav",
      isOut: false,
      strikeRate: 206.67,
    });
    expect(inn.bowling[0]).toMatchObject({
      bowlerName: "W. Hasaranga",
      legalBalls: 22,
      overs: "3.4",
      wickets: 1,
      wides: 2,
      noBalls: 1,
      economy: 9.27,
    });
    expect(inn.extras).toEqual({ byes: 1, legByes: 2, wides: 5, noBalls: 1, penalty: 0, total: 9 });
    expect(sc.unavailableNotes.length).toBeGreaterThanOrEqual(2);
  });

  it("caches match_info responses and falls back to stale cache on provider failure", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "success", data: indiaSlMatchInfo }), { status: 200 }),
    );

    const first = await getRealMatchInfo(indiaSlMatchInfo.id);
    const second = await getRealMatchInfo(indiaSlMatchInfo.id);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first.id).toBe(second.id);
    expect(second.stale).toBe(false);

    // Expire cache by mocking Date.now forward
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
    fetchSpy.mockRejectedValueOnce(new Error("Upstream network error with test-secret-api-key-12345"));
    const stale = await getRealMatchInfo(indiaSlMatchInfo.id);
    expect(stale.stale).toBe(true);
    expect(stale.id).toBe(indiaSlMatchInfo.id);
    nowSpy.mockRestore();
  });

  it("redacts API keys in provider error messages", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ status: "failure", reason: "Bad key test-secret-api-key-12345" }),
        { status: 200 },
      ),
    );
    await expect(getRealMatchScorecard("11111111-2222-3333-4444-555555555555")).rejects.toThrow(/<REDACTED>/);
    await expect(
      Promise.resolve().then(() => {
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
          new Response(JSON.stringify({ status: "failure", reason: "Bad key test-secret-api-key-12345" }), { status: 200 }),
        );
        return getRealMatchScorecard("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
      }),
    ).rejects.not.toThrow(/test-secret-api-key-12345/);
  });

  it("serves /api/live endpoints safely and never exposes the API key", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      const target = String(url);
      if (target.includes("/match_scorecard")) {
        return Promise.resolve(new Response(JSON.stringify({ status: "success", data: indiaSlScorecard }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ status: "success", data: indiaSlMatchInfo }), { status: 200 }));
    });

    const statusRes = await request(app).get("/api/live/status");
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.configured).toBe(true);
    expect(JSON.stringify(statusRes.body)).not.toContain("test-secret-api-key-12345");

    const invalidRes = await request(app).get("/api/live/matches/bad!");
    expect(invalidRes.status).toBe(400);

    const infoRes = await request(app).get(`/api/live/matches/${indiaSlMatchInfo.id}`);
    expect(infoRes.status).toBe(200);
    expect(infoRes.body.source).toBe("REAL");
    expect(JSON.stringify(infoRes.body)).not.toContain("test-secret-api-key-12345");

    const scRes = await request(app).get(`/api/live/matches/${indiaSlMatchInfo.id}/scorecard`);
    expect(scRes.status).toBe(200);
    expect(scRes.body.innings[0].totalRuns).toBe(148);
    expect(JSON.stringify(scRes.body)).not.toContain("test-secret-api-key-12345");
  });

  it("returns 503 when CRICKETDATA_API_KEY is not configured", async () => {
    env.CRICKETDATA_API_KEY = "";
    const statusRes = await request(app).get("/api/live/status");
    expect(statusRes.body.configured).toBe(false);

    const infoRes = await request(app).get(`/api/live/matches/${indiaSlMatchInfo.id}`);
    expect(infoRes.status).toBe(503);
  });
});
