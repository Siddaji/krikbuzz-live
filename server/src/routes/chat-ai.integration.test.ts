import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import request from "supertest";
import WebSocket from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../app.js";
import { prisma } from "../config/prisma.js";
import { LiveWebSocket } from "../services/websocket.js";
import { setEngagementWebSocket } from "./engagement.js";
import { generateCommentary, moderateChat } from "../services/ai.js";
import { env } from "../config/env.js";

describe("chat and Ask the Match PostgreSQL integration", () => {
  let server: Server;
  let live: LiveWebSocket;
  let port: number;
  let matchId: string;
  let fanId: string;
  let token: string;

  beforeAll(async () => {
    matchId = `chat-ai-${randomUUID()}`;
    await prisma.match.create({
      data: {
        id: matchId,
        title: "Chat AI integration fixture",
        teamA: "Home",
        teamB: "Away",
        battingTeam: "Home",
        bowlingTeam: "Away",
        totalRuns: 84,
        wickets: 2,
        legalBalls: 24,
        lastSeq: 24,
      },
    });
    const email = `chat-${randomUUID()}@example.com`;
    const passwordHash = await bcrypt.hash("ChatPassword123", 12);
    const fan = await prisma.user.create({
      data: { name: "Chat Fan", email, passwordHash },
      select: { id: true },
    });
    fanId = fan.id;
    const login = await request(app).post("/api/auth/login").send({
      email,
      password: "ChatPassword123",
    });
    token = login.body.token as string;

    await prisma.ball.createMany({
      data: [
        {
          id: `${matchId}-ball-1`,
          matchId,
          seq: 1,
          cycleNumber: 1,
          innings: 1,
          overNumber: 1,
          ballNumber: 1,
          batterName: "Top Batter",
          bowlerName: "Away Bowler",
          batterRuns: 4,
          extraRuns: 0,
          totalRuns: 4,
          isLegal: true,
          isWicket: false,
          extraType: "NONE",
        },
        {
          id: `${matchId}-ball-2`,
          matchId,
          seq: 2,
          cycleNumber: 1,
          innings: 1,
          overNumber: 1,
          ballNumber: 2,
          batterName: "Top Batter",
          bowlerName: "Away Bowler",
          batterRuns: 6,
          extraRuns: 0,
          totalRuns: 6,
          isLegal: true,
          isWicket: false,
          extraType: "NONE",
        },
      ],
    });

    server = createServer(app);
    live = new LiveWebSocket(server);
    setEngagementWebSocket(live);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Chat test server did not bind");
    port = address.port;
  });

  afterAll(async () => {
    live.close();
    if (server.listening) {
      server.close();
      await once(server, "close");
    }
    await prisma.chatMessage.deleteMany({ where: { matchId } });
    await prisma.match.delete({ where: { id: matchId } });
    await prisma.user.delete({ where: { id: fanId } });
  });

  it("persists allowed chat and broadcasts only allowed messages to the match room", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=0`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const broadcasts: Array<{ type: string; message?: { text: string } }> = [];
    socket.on("message", (raw) => broadcasts.push(JSON.parse(raw.toString())));

    const allowed = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Great shot!" });
    expect(allowed.status).toBe(201);
    expect(allowed.body.text).toBe("Great shot!");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(broadcasts.some((item) => item.type === "chat" && item.message?.text === "Great shot!")).toBe(true);
    expect(await prisma.chatMessage.count({ where: { matchId, userId: fanId } })).toBe(1);

    const abusive = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "You are an idiot" });
    expect(abusive.status).toBe(422);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(broadcasts.some((item) => item.message?.text === "You are an idiot")).toBe(false);
    expect(await prisma.chatMessage.count({ where: { matchId, userId: fanId } })).toBe(1);

    const noAuth = await request(app).post(`/api/matches/${matchId}/chat`).send({ text: "Hello" });
    expect(noAuth.status).toBe(401);

    const empty = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${token}`)
      .send({ text: " " });
    expect(empty.status).toBe(400);

    socket.close();
  }, 30000);

  it("rate limits five accepted messages in ten seconds", async () => {
    const email = `chat-burst-${randomUUID()}@example.com`;
    const password = "ChatPassword123";
    await request(app).post("/api/auth/signup").send({
      name: "Burst Fan",
      email,
      password,
    });
    const login = await request(app).post("/api/auth/login").send({ email, password });
    const burstToken = login.body.token as string;
    const burstUser = await prisma.user.findUniqueOrThrow({ where: { email } });
    const responses = await Promise.all(Array.from({ length: 6 }, (_, index) =>
      request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${burstToken}`)
        .send({ text: `Fan message ${index}` }),
    ));
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201, 429]);
    await prisma.chatMessage.deleteMany({ where: { matchId, userId: burstUser.id } });
    await prisma.user.delete({ where: { id: burstUser.id } });
  }, 30000);

  it("answers supported facts deterministically and refuses unsupported questions", async () => {
    const topScorer = await request(app).post(`/api/matches/${matchId}/ask`).send({
      question: "Who is the top scorer?",
    });
    expect(topScorer.status).toBe(200);
    expect(topScorer.body.answer).toContain("Top Batter");
    expect(topScorer.body.answer).toContain("10 runs");

    const score = await request(app).post(`/api/matches/${matchId}/ask`).send({
      question: "How many total runs?",
    });
    expect(score.body.answer).toContain("84 runs");

    const wickets = await request(app).post(`/api/matches/${matchId}/ask`).send({
      question: "How many wickets?",
    });
    expect(wickets.body.answer).toContain("2 wickets");

    const rate = await request(app).post(`/api/matches/${matchId}/ask`).send({
      question: "What is the run rate?",
    });
    expect(rate.body.answer).toContain("21.00");

    const boundaries = await request(app).post(`/api/matches/${matchId}/ask`).send({
      question: "How many boundaries?",
    });
    expect(boundaries.body.answer).toContain("1 fours");
    expect(boundaries.body.answer).toContain("1 sixes");

    const unsupported = await request(app).post(`/api/matches/${matchId}/ask`).send({
      question: "What is the weather tomorrow?",
    });
    expect(unsupported.body.answer).toBe("I cannot answer that from the available match data.");
  }, 30000);

  it("reports Gemini availability honestly and verifies generated commentary shape", async () => {
    const moderation = await moderateChat("Great cricket match!");
    expect(moderation.allowed).toBe(true);
    const commentary = await generateCommentary(
      { totalRuns: 4, isWicket: false, batterRuns: 4, extraType: "NONE" },
      { battingTeam: "Home" },
    );
    expect(commentary.text.length).toBeGreaterThan(0);
    if (!env.GEMINI_API_KEY) {
      expect(commentary.source).toBe("FALLBACK");
    } else {
      expect(["GEMINI", "FALLBACK"]).toContain(commentary.source);
    }
  }, 30000);
});
