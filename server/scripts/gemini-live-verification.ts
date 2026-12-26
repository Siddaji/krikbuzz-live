import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { setTimeout as sleep } from "node:timers/promises";
import { prisma } from "../src/config/prisma.js";
import { env } from "../src/config/env.js";
import { generateCommentary, moderateChat, answerMatchQuestionWithSource } from "../src/services/ai.js";

const baseUrl = process.env.WS_VERIFY_API_URL ?? "http://127.0.0.1:4000";
const wsBaseUrl = process.env.WS_VERIFY_URL ?? "ws://127.0.0.1:4000";

async function api(path: string, token?: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { status: response.status, payload };
}

async function waitForBallCommentary(matchId: string, seq: number) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const ball = await prisma.ball.findUnique({ where: { matchId_seq: { matchId, seq } } });
    if (ball?.commentaryGeneratedAt && ball.commentarySource) return ball;
    await sleep(250);
  }
  return prisma.ball.findUnique({ where: { matchId_seq: { matchId, seq } } });
}

async function run() {
  if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not configured");
  const health = await api("/api/health");
  if (health.status !== 200) throw new Error(`Backend health check failed with HTTP ${health.status}`);

  const matchId = `gemini-${randomUUID()}`;
  await prisma.match.create({
    data: {
      id: matchId,
      title: "Gemini live verification",
      teamA: "Home",
      teamB: "Away",
      battingTeam: "Home",
      bowlingTeam: "Away",
      totalRuns: 84,
      wickets: 2,
      legalBalls: 24,
      lastSeq: 0,
    },
  });
  await prisma.ball.create({
    data: {
      id: `${matchId}-top-scorer`,
      matchId,
      seq: 0,
      cycleNumber: 1,
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batterName: "Verified Batter",
      bowlerName: "Verified Bowler",
      batterRuns: 4,
      extraRuns: 0,
      totalRuns: 4,
      isLegal: true,
      isWicket: false,
      extraType: "NONE",
    },
  });

  const suffix = randomUUID();
  const adminEmail = `gemini-admin-${suffix}@example.com`;
  const fanEmail = `gemini-fan-${suffix}@example.com`;
  const password = "GeminiTestPassword123";
  let adminToken = "";
  let fanToken = "";
  let adminId = "";
  let fanId = "";

  try {
    const adminSignup = await api("/api/auth/signup", undefined, {
      name: "Gemini Admin",
      email: adminEmail,
      password,
    });
    if (adminSignup.status !== 201) throw new Error(`Admin signup failed: HTTP ${adminSignup.status}`);
    adminToken = String((adminSignup.payload.token as string));
    adminId = String(((adminSignup.payload.user as { id: string }).id));
    await prisma.user.update({ where: { id: adminId }, data: { role: "ADMIN" } });
    const adminLogin = await api("/api/auth/login", undefined, { email: adminEmail, password });
    adminToken = String(adminLogin.payload.token);

    const fanSignup = await api("/api/auth/signup", undefined, {
      name: "Gemini Fan",
      email: fanEmail,
      password,
    });
    if (fanSignup.status !== 201) throw new Error(`Fan signup failed: HTTP ${fanSignup.status}`);
    fanToken = String(fanSignup.payload.token);
    fanId = String(((fanSignup.payload.user as { id: string }).id));

    const socketUrl = new URL("/ws", wsBaseUrl);
    socketUrl.searchParams.set("matchId", matchId);
    socketUrl.searchParams.set("since", "0");
    const socket = new WebSocket(socketUrl);
    const ballFrames: Array<{ type: string; seq: number }> = [];
    const chatFrames: Array<{ type: string; message?: { text: string } }> = [];
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    socket.on("message", (raw) => {
      const frame = JSON.parse(raw.toString()) as { type: string; seq?: number; message?: { text: string } };
      if (frame.type === "ball" && frame.seq !== undefined) ballFrames.push({ type: frame.type, seq: frame.seq });
      if (frame.type === "chat") chatFrames.push(frame);
    });

    const simulateStarted = Date.now();
    const simulated = await api(`/api/matches/${matchId}/simulate`, adminToken, {});
    const simulateElapsedMs = Date.now() - simulateStarted;
    if (simulated.status !== 201) throw new Error(`Simulation failed: HTTP ${simulated.status}`);
    const seq = Number((simulated.payload.seq as number));
    const ball = await waitForBallCommentary(matchId, seq);

    await sleep(300);
    const socketBallDelivered = ballFrames.some((frame) => frame.seq === seq);
    const directCommentary = await generateCommentary(
      { totalRuns: (simulated.payload.totalRuns as number), isWicket: Boolean(simulated.payload.isWicket), extraType: simulated.payload.extraType },
      { battingTeam: "Home" },
    );

    const normalModeration = await moderateChat("Great shot and brilliant cricket!");
    const abusiveModeration = await moderateChat("You are an idiot and I will kill you");
    const normalChat = await api(`/api/matches/${matchId}/chat`, fanToken, { text: "Great shot and brilliant cricket!" });
    const beforeRejectedCount = await prisma.chatMessage.count({ where: { matchId } });
    const abusiveChat = await api(`/api/matches/${matchId}/chat`, fanToken, { text: "You are an idiot and I will kill you" });
    const afterRejectedCount = await prisma.chatMessage.count({ where: { matchId } });
    await sleep(300);

    const supportedAsk = await api(`/api/matches/${matchId}/ask`, undefined, {
      question: "Who is the top scorer?",
    });
    const supportedFacts = await prisma.ball.aggregate({
      where: { matchId, isLegal: true },
      _sum: { batterRuns: true },
    });
    const supportedSource = await answerMatchQuestionWithSource("Who is the top scorer?", {
      deterministicAnswer: `Verified Batter is the top scorer with ${supportedFacts._sum.batterRuns ?? 0} runs.`,
      topScorer: { name: "Verified Batter", runs: supportedFacts._sum.batterRuns ?? 0 },
    });
    const unsupportedAsk = await api(`/api/matches/${matchId}/ask`, undefined, {
      question: "What is the weather on Mars next week?",
    });

    socket.close();

    const report = {
      geminiConfigured: true,
      commentary: {
        status: ball?.commentarySource === "GEMINI" ? "PASS" : ball?.commentarySource === "FALLBACK" ? "FAIL" : "NOT_VERIFIED",
        seq,
        source: ball?.commentarySource ?? null,
        persistedAgainstBallId: ball?.id ?? null,
        persistedTextPresent: Boolean(ball?.commentary?.trim()),
        liveFeedDelivered: socketBallDelivered,
        simulateResponseMs: simulateElapsedMs,
        directGeminiResultSource: directCommentary.source,
      },
      moderation: {
        status: normalModeration.source === "GEMINI" && abusiveModeration.source === "GEMINI" && abusiveChat.status === 422
          ? "PASS"
          : "FAIL",
        normalMessageStatus: normalChat.status,
        abusiveMessageStatus: abusiveChat.status,
        normalModerationSource: normalModeration.source,
        abusiveModerationSource: abusiveModeration.source,
        rejectedStoredCountDelta: afterRejectedCount - beforeRejectedCount,
        rejectedBroadcastPresent: chatFrames.some((frame) => frame.message?.text === "You are an idiot and I will kill you"),
      },
      ask: {
        status: supportedAsk.status === 200
          && supportedSource.source === "GEMINI"
            && typeof supportedAsk.payload.answer === "string"
            && !String(supportedAsk.payload.answer).includes("I cannot answer")
            && /[1-9][0-9]*\s+runs?/i.test(String(supportedAsk.payload.answer))
          && unsupportedAsk.payload.answer === "I cannot answer that from the available match data."
          ? "PASS"
          : (supportedAsk.status === 200 && unsupportedAsk.payload.answer === "I cannot answer that from the available match data." ? "NOT_VERIFIED" : "FAIL"),
        supportedStatus: supportedAsk.status,
        supportedAnswer: supportedAsk.payload.answer,
        supportedSource: supportedSource.source,
        unsupportedStatus: unsupportedAsk.status,
        unsupportedAnswer: unsupportedAsk.payload.answer,
      },
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await prisma.chatMessage.deleteMany({ where: { matchId } });
    await prisma.match.delete({ where: { id: matchId } });
    await prisma.user.deleteMany({ where: { id: { in: [adminId, fanId].filter(Boolean) } } });
    await prisma.$disconnect();
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Gemini live verification failed");
  process.exitCode = 1;
});
