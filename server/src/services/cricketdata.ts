import { z } from "zod";
import { env } from "../config/env.js";
import { HttpError } from "../middleware/errors.js";
import type {
  BatterScorecard,
  BowlerScorecard,
  ExtrasBreakdown,
  InningsScorecard,
  ScorecardResponse,
} from "./scorecard.js";

const teamInfoSchema = z.object({
  name: z.string(),
  shortname: z.string().optional(),
  img: z.string().optional(),
});

const scoreSchema = z.object({
  r: z.coerce.number().default(0),
  w: z.coerce.number().default(0),
  o: z.coerce.number().default(0),
  inning: z.string().default(""),
});

const matchInfoDataSchema = z.object({
  id: z.string(),
  name: z.string(),
  matchType: z.string().optional(),
  status: z.string().optional(),
  venue: z.string().optional(),
  date: z.string().optional(),
  dateTimeGMT: z.string().optional(),
  teams: z.array(z.string()).default([]),
  teamInfo: z.array(teamInfoSchema).optional(),
  score: z.array(scoreSchema).optional(),
  tossWinner: z.string().optional(),
  tossChoice: z.string().optional(),
  series_id: z.string().optional(),
  fantasyEnabled: z.boolean().optional(),
  bbbEnabled: z.boolean().optional(),
  hasSquad: z.boolean().optional(),
  matchStarted: z.boolean().optional(),
  matchEnded: z.boolean().optional(),
});

const battingEntrySchema = z.object({
  batsman: z.object({ id: z.string().optional(), name: z.string() }).optional(),
  "dismissal-text": z.string().optional(),
  dismissal: z.string().optional(),
  r: z.coerce.number().default(0),
  b: z.coerce.number().default(0),
  "4s": z.coerce.number().default(0),
  "6s": z.coerce.number().default(0),
  sr: z.coerce.number().optional(),
});

const bowlingEntrySchema = z.object({
  bowler: z.object({ id: z.string().optional(), name: z.string() }).optional(),
  o: z.coerce.number().default(0),
  m: z.coerce.number().default(0),
  r: z.coerce.number().default(0),
  w: z.coerce.number().default(0),
  nb: z.coerce.number().default(0),
  wd: z.coerce.number().default(0),
  eco: z.coerce.number().optional(),
});

const extrasSchema = z.object({
  r: z.coerce.number().optional(),
  b: z.coerce.number().optional(),
  lb: z.coerce.number().optional(),
  w: z.coerce.number().optional(),
  nb: z.coerce.number().optional(),
  p: z.coerce.number().optional(),
});

const scorecardInningsSchema = z.object({
  inning: z.string().default(""),
  batting: z.array(battingEntrySchema).optional(),
  bowling: z.array(bowlingEntrySchema).optional(),
  extras: extrasSchema.optional(),
  totals: z.object({
    R: z.coerce.number().optional(),
    O: z.coerce.number().optional(),
    W: z.coerce.number().optional(),
    RR: z.coerce.number().optional(),
  }).optional(),
});

const matchScorecardDataSchema = matchInfoDataSchema.extend({
  scorecard: z.array(scorecardInningsSchema).optional(),
});

const providerEnvelopeSchema = z.object({
  status: z.string(),
  reason: z.string().optional(),
  data: z.unknown().optional(),
  info: z.object({
    hitsToday: z.number().optional(),
    hitsUsed: z.number().optional(),
    hitsLimit: z.number().optional(),
    credits: z.number().optional(),
  }).optional(),
});

export type RealMatchScore = {
  runs: number;
  wickets: number;
  overs: string;
  inning: string;
};

export type RealMatchInfo = {
  source: "REAL";
  provider: "CRICKETDATA";
  id: string;
  title: string;
  matchType: string | null;
  status: "LIVE" | "COMPLETED" | "UPCOMING";
  statusText: string;
  venue: string | null;
  date: string | null;
  dateTimeGMT: string | null;
  teamA: string;
  teamB: string;
  teamInfo: Array<{ name: string; shortname: string; img?: string }>;
  scores: RealMatchScore[];
  tossWinner: string | null;
  tossChoice: string | null;
  fantasyEnabled: boolean;
  bbbEnabled: boolean;
  hasSquad: boolean;
  matchStarted: boolean;
  matchEnded: boolean;
  cachedAt: string;
  stale: boolean;
};

export type RealMatchScorecardResult = ScorecardResponse & {
  source: "REAL";
  provider: "CRICKETDATA";
  cachedAt: string;
  stale: boolean;
  bbbEnabled: boolean;
  unavailableNotes: string[];
};

const MATCH_ID_PATTERN = /^[a-zA-Z0-9-]{6,80}$/;
const MANUAL_REFRESH_COOLDOWN_MS = 15_000;

type CacheEntry<T> = {
  value: T;
  fetchedAt: number;
};

const infoCache = new Map<string, CacheEntry<RealMatchInfo>>();
const scorecardCache = new Map<string, CacheEntry<RealMatchScorecardResult>>();

export function clearCricketDataCache() {
  infoCache.clear();
  scorecardCache.clear();
}

export function validateRealMatchId(matchId: string): string {
  const trimmed = matchId.trim();
  if (!MATCH_ID_PATTERN.test(trimmed)) {
    throw new HttpError(400, "Invalid CricketData match ID");
  }
  return trimmed;
}

export function oversToLegalBalls(overs: number): number {
  if (!Number.isFinite(overs) || overs < 0) return 0;
  const whole = Math.floor(overs);
  const fraction = Math.round((overs - whole) * 10);
  const balls = Math.min(5, Math.max(0, fraction));
  return whole * 6 + balls;
}

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function redactKey(text: string, apiKey?: string): string {
  if (!apiKey) return text;
  return text.split(apiKey).join("<REDACTED>");
}

async function fetchCricketDataEndpoint(endpoint: "match_info" | "match_scorecard", matchId: string): Promise<unknown> {
  const apiKey = env.CRICKETDATA_API_KEY?.trim();
  if (!apiKey) {
    throw new HttpError(503, "CricketData API is not configured on the server");
  }

  const base = env.CRICKETDATA_BASE_URL.replace(/\/+$/, "");
  const url = `${base}/${endpoint}?apikey=${encodeURIComponent(apiKey)}&id=${encodeURIComponent(matchId)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.CRICKETDATA_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new HttpError(502, `CricketData provider returned HTTP ${response.status}`);
    }
    const raw = await response.json();
    const envelope = providerEnvelopeSchema.parse(raw);
    if (envelope.status !== "success" || !envelope.data) {
      const safeReason = redactKey(envelope.reason ?? "Provider returned failure status", apiKey);
      throw new HttpError(502, safeReason);
    }
    return envelope.data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new HttpError(504, "CricketData request timed out");
    }
    const safeMsg = redactKey(error instanceof Error ? error.message : "Unknown provider error", apiKey);
    throw new HttpError(502, `Unable to fetch data from CricketData: ${safeMsg}`);
  } finally {
    clearTimeout(timeout);
  }
}

export function normalizeMatchInfo(rawData: unknown, fetchedAt = new Date()): RealMatchInfo {
  const parsed = matchInfoDataSchema.parse(rawData);
  const teamA = parsed.teams[0] ?? parsed.teamInfo?.[0]?.name ?? "Team A";
  const teamB = parsed.teams[1] ?? parsed.teamInfo?.[1]?.name ?? "Team B";
  const status: RealMatchInfo["status"] = parsed.matchEnded
    ? "COMPLETED"
    : parsed.matchStarted
      ? "LIVE"
      : "UPCOMING";

  return {
    source: "REAL",
    provider: "CRICKETDATA",
    id: parsed.id,
    title: parsed.name,
    matchType: parsed.matchType ?? null,
    status,
    statusText: parsed.status ?? status,
    venue: parsed.venue ?? null,
    date: parsed.date ?? null,
    dateTimeGMT: parsed.dateTimeGMT ?? null,
    teamA,
    teamB,
    teamInfo: (parsed.teamInfo ?? []).map((t) => ({
      name: t.name,
      shortname: t.shortname ?? t.name.slice(0, 3).toUpperCase(),
      ...(t.img ? { img: t.img } : {}),
    })),
    scores: (parsed.score ?? []).map((s) => ({
      runs: s.r,
      wickets: s.w,
      overs: formatOvers(oversToLegalBalls(s.o)),
      inning: s.inning,
    })),
    tossWinner: parsed.tossWinner ?? null,
    tossChoice: parsed.tossChoice ?? null,
    fantasyEnabled: Boolean(parsed.fantasyEnabled),
    bbbEnabled: Boolean(parsed.bbbEnabled),
    hasSquad: Boolean(parsed.hasSquad),
    matchStarted: Boolean(parsed.matchStarted),
    matchEnded: Boolean(parsed.matchEnded),
    cachedAt: fetchedAt.toISOString(),
    stale: false,
  };
}

export function normalizeMatchScorecard(rawData: unknown, fetchedAt = new Date()): RealMatchScorecardResult {
  const parsed = matchScorecardDataSchema.parse(rawData);
  const teamA = parsed.teams[0] ?? parsed.teamInfo?.[0]?.name ?? "Team A";
  const teamB = parsed.teams[1] ?? parsed.teamInfo?.[1]?.name ?? "Team B";
  const matchStatus = parsed.matchEnded ? "COMPLETED" : parsed.matchStarted ? "LIVE" : "UPCOMING";
  const rawInnings = parsed.scorecard ?? [];
  const rawScores = parsed.score ?? [];

  const innings: InningsScorecard[] = rawInnings.map((inn, idx) => {
    const scoreFallback = rawScores[idx];
    const inningName = inn.inning || scoreFallback?.inning || `Innings ${idx + 1}`;
    const battingTeam = inningName.toLowerCase().includes(teamB.toLowerCase()) ? teamB : teamA;
    const bowlingTeam = battingTeam === teamA ? teamB : teamA;

    const batting: BatterScorecard[] = (inn.batting ?? []).map((b) => {
      const dismissal = b["dismissal-text"] || b.dismissal || "not out";
      const isOut = dismissal.toLowerCase() !== "not out" && !dismissal.toLowerCase().includes("retired hurt");
      const strikeRate = typeof b.sr === "number"
        ? Number(b.sr.toFixed(2))
        : b.b === 0 ? 0 : Number(((b.r * 100) / b.b).toFixed(2));
      return {
        batterName: b.batsman?.name ?? "Batter",
        runs: b.r,
        balls: b.b,
        fours: b["4s"],
        sixes: b["6s"],
        strikeRate,
        isOut,
        dismissal,
      };
    });

    const bowling: BowlerScorecard[] = (inn.bowling ?? []).map((bw) => {
      const legalBalls = oversToLegalBalls(bw.o);
      const economy = typeof bw.eco === "number"
        ? Number(bw.eco.toFixed(2))
        : legalBalls === 0 ? 0 : Number(((bw.r * 6) / legalBalls).toFixed(2));
      return {
        bowlerName: bw.bowler?.name ?? "Bowler",
        legalBalls,
        overs: formatOvers(legalBalls),
        maidens: bw.m,
        runs: bw.r,
        wickets: bw.w,
        economy,
        wides: bw.wd,
        noBalls: bw.nb,
      };
    });

    const byes = inn.extras?.b ?? 0;
    const legByes = inn.extras?.lb ?? 0;
    const wides = inn.extras?.w ?? 0;
    const noBalls = inn.extras?.nb ?? 0;
    const penalty = inn.extras?.p ?? 0;
    const extrasTotal = inn.extras?.r ?? (byes + legByes + wides + noBalls + penalty);
    const extras: ExtrasBreakdown = {
      byes,
      legByes,
      wides,
      noBalls,
      penalty,
      total: extrasTotal,
    };

    const battingRuns = batting.reduce((sum, b) => sum + b.runs, 0);
    const totalRuns = inn.totals?.R ?? scoreFallback?.r ?? (battingRuns + extrasTotal);
    const wickets = inn.totals?.W ?? scoreFallback?.w ?? batting.filter((b) => b.isOut).length;
    const legalBalls = oversToLegalBalls(inn.totals?.O ?? scoreFallback?.o ?? 0);
    const runRate = typeof inn.totals?.RR === "number"
      ? Number(inn.totals.RR.toFixed(2))
      : legalBalls === 0 ? 0 : Number(((totalRuns * 6) / legalBalls).toFixed(2));

    return {
      inningsNumber: idx + 1,
      battingTeam,
      bowlingTeam,
      totalRuns,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate,
      isLive: matchStatus === "LIVE" && idx === rawInnings.length - 1,
      extras,
      batting,
      bowling,
      fallOfWickets: [],
      partnerships: [],
    };
  });

  const unavailableNotes: string[] = [
    "Fall of wickets and partnerships are not provided by CricketData match_scorecard.",
  ];
  if (!parsed.bbbEnabled) {
    unavailableNotes.push("Ball-by-ball commentary is unavailable for this match (bbbEnabled=false).");
  }

  return {
    source: "REAL",
    provider: "CRICKETDATA",
    matchId: parsed.id,
    title: parsed.name,
    teamA,
    teamB,
    status: matchStatus,
    currentInnings: Math.max(1, innings.length),
    innings,
    cachedAt: fetchedAt.toISOString(),
    stale: false,
    bbbEnabled: Boolean(parsed.bbbEnabled),
    unavailableNotes,
  };
}

export async function getRealMatchInfo(matchId: string, forceRefresh = false): Promise<RealMatchInfo> {
  const id = validateRealMatchId(matchId);
  const now = Date.now();
  const cached = infoCache.get(id);

  if (cached) {
    const age = now - cached.fetchedAt;
    if (!forceRefresh && age < env.CRICKETDATA_CACHE_TTL_MS) {
      return cached.value;
    }
    if (forceRefresh && age < MANUAL_REFRESH_COOLDOWN_MS) {
      return cached.value;
    }
  }

  try {
    const raw = await fetchCricketDataEndpoint("match_info", id);
    const normalized = normalizeMatchInfo(raw, new Date(now));
    infoCache.set(id, { value: normalized, fetchedAt: now });
    return normalized;
  } catch (error) {
    if (cached) {
      return { ...cached.value, stale: true };
    }
    throw error;
  }
}

export async function getRealMatchScorecard(matchId: string, forceRefresh = false): Promise<RealMatchScorecardResult> {
  const id = validateRealMatchId(matchId);
  const now = Date.now();
  const cached = scorecardCache.get(id);

  if (cached) {
    const age = now - cached.fetchedAt;
    if (!forceRefresh && age < env.CRICKETDATA_CACHE_TTL_MS) {
      return cached.value;
    }
    if (forceRefresh && age < MANUAL_REFRESH_COOLDOWN_MS) {
      return cached.value;
    }
  }

  try {
    const raw = await fetchCricketDataEndpoint("match_scorecard", id);
    const normalized = normalizeMatchScorecard(raw, new Date(now));
    scorecardCache.set(id, { value: normalized, fetchedAt: now });
    return normalized;
  } catch (error) {
    if (cached) {
      return { ...cached.value, stale: true };
    }
    throw error;
  }
}
