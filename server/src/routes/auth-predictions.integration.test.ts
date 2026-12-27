import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { app } from "../app.js";
import { simulateDelivery } from "../services/simulator.js";

type Account = { id: string; email: string; token: string; role: "FAN" | "ADMIN" };
const usersCreated: string[] = [];
const matchesCreated: string[] = [];

async function createMatch() {
  const id = `auth-pred-${randomUUID()}`;
  await prisma.match.create({
    data: {
      id,
      title: "Authentication and prediction integration fixture",
      teamA: "Home",
      teamB: "Away",
      battingTeam: "Home",
      bowlingTeam: "Away",
    },
  });
  matchesCreated.push(id);
  return id;
}

async function signup(name = "Test Fan"): Promise<Account> {
  const email = `fan-${randomUUID()}@example.com`;
  const response = await request(app).post("/api/auth/signup").send({
    email,
    password: "TestPassword123",
    name,
  });
  expect(response.status).toBe(201);
  usersCreated.push(response.body.user.id as string);
  return {
    id: response.body.user.id as string,
    email,
    token: response.body.token as string,
    role: response.body.user.role as "FAN" | "ADMIN",
  };
}

function predict(matchId: string, account: Account, body: Record<string, unknown>) {
  return request(app)
    .post(`/api/matches/${matchId}/predictions`)
    .set("Authorization", `Bearer ${account.token}`)
    .send(body);
}

async function waitForCommentary(matchId: string, seq: number) {
  await vi.waitFor(async () => {
    const ball = await prisma.ball.findUnique({ where: { matchId_seq: { matchId, seq } } });
    expect(ball?.commentaryGeneratedAt).not.toBeNull();
  }, { timeout: 30000, interval: 25 });
}

afterEach(async () => {
  if (matchesCreated.length) {
    await prisma.match.deleteMany({ where: { id: { in: matchesCreated.splice(0) } } });
  }
  if (usersCreated.length) {
    await prisma.user.deleteMany({ where: { id: { in: usersCreated.splice(0) } } });
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("authentication API with PostgreSQL", () => {
  it("registers and logs in using the competition contract and rejects duplicate or unsafe input", async () => {
    const email = `test-${randomUUID()}@example.com`;
    let userId: string | undefined;
    try {
      const signupResponse = await request(app).post("/api/auth/signup").send({
        email,
        password: "TestPassword123",
        name: "Test User",
      });
      expect(signupResponse.status).toBe(201);
      expect(signupResponse.body.token).toEqual(expect.any(String));
      expect(signupResponse.body.user).toMatchObject({
        name: "Test User",
        email,
        role: "FAN",
      });
      expect(signupResponse.body.user.passwordHash).toBeUndefined();
      userId = signupResponse.body.user.id as string;
      usersCreated.push(userId);

      const tokenPayload = jwt.verify(signupResponse.body.token as string, env.JWT_SECRET) as { id: string; role: string };
      expect(tokenPayload).toMatchObject({ id: userId, role: "FAN" });

      const persistedUser = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(persistedUser.passwordHash).not.toBe("TestPassword123");
      await expect(bcrypt.compare("TestPassword123", persistedUser.passwordHash)).resolves.toBe(true);

      const loginResponse = await request(app).post("/api/auth/login").send({
        email,
        password: "TestPassword123",
      });
      expect(loginResponse.status).toBe(200);
      expect(loginResponse.body.token).toEqual(expect.any(String));
      expect(loginResponse.body.user).toMatchObject({ id: userId, email, role: "FAN" });

      const duplicateResponse = await request(app).post("/api/auth/signup").send({
        email,
        password: "TestPassword123",
        name: "Duplicate User",
      });
      expect(duplicateResponse.status).toBe(409);

      const invalidPassword = await request(app).post("/api/auth/signup").send({
        email: `invalid-${randomUUID()}@example.com`,
        password: "short",
        name: "Invalid User",
      });
      expect(invalidPassword.status).toBe(400);

      const wrongPassword = await request(app).post("/api/auth/login").send({
        email,
        password: "DifferentPassword123",
      });
      expect(wrongPassword.status).toBe(401);

      const selfAdmin = await request(app).post("/api/auth/signup").send({
        email: `self-admin-${randomUUID()}@example.com`,
        password: "TestPassword123",
        name: "Self Admin",
        role: "ADMIN",
      });
      expect(selfAdmin.status).toBe(400);
    } finally {
      if (userId) await prisma.user.deleteMany({ where: { id: userId } });
      const stray = await prisma.user.findUnique({ where: { email } });
      if (stray) await prisma.user.delete({ where: { id: stray.id } });
      const index = userId ? usersCreated.indexOf(userId) : -1;
      if (index >= 0) usersCreated.splice(index, 1);
    }
  }, 30000);

  it("requires authentication and reserves simulation for ADMIN users", async () => {
    const matchId = await createMatch();
    const fan = await signup("Regular Fan");
    const adminEmail = `admin-${randomUUID()}@example.com`;
    const adminHash = await bcrypt.hash("AdminPassword123", 12);
    const admin = await prisma.user.create({
      data: { name: "Fixture Admin", email: adminEmail, passwordHash: adminHash, role: "ADMIN" },
      select: { id: true },
    });
    usersCreated.push(admin.id);
    const login = await request(app).post("/api/auth/login").send({
      email: adminEmail,
      password: "AdminPassword123",
    });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe("ADMIN");
    const adminAccount: Account = {
      id: admin.id,
      email: adminEmail,
      token: login.body.token as string,
      role: "ADMIN",
    };

    expect((await request(app).post(`/api/matches/${matchId}/predictions`).send({ bucket: "0-5" })).status).toBe(401);
    expect((await request(app).post(`/api/matches/${matchId}/simulate`).send({})).status).toBe(401);
    expect((await request(app).post(`/api/matches/${matchId}/simulate`)
      .set("Authorization", `Bearer ${fan.token}`).send({})).status).toBe(403);

    const simulated = await request(app).post(`/api/matches/${matchId}/simulate`)
      .set("Authorization", `Bearer ${adminAccount.token}`).send({});
    expect(simulated.status).toBe(201);
    expect(await prisma.ball.count({ where: { matchId } })).toBe(1);
    await waitForCommentary(matchId, simulated.body.seq as number);

    expect((await request(app).post("/api/matches/missing-match-id/predictions")
      .set("Authorization", `Bearer ${fan.token}`).send({ bucket: "0-5" })).status).toBe(404);
    expect((await request(app).get("/api/matches/missing-match-id/predictions/me")
      .set("Authorization", `Bearer ${fan.token}`)).status).toBe(404);
    expect((await request(app).post("/api/matches/missing-match-id/simulate")
      .set("Authorization", `Bearer ${adminAccount.token}`).send({})).status).toBe(404);
    expect((await request(app).get("/api/matches/missing-match-id/leaderboard")).status).toBe(404);
  }, 30000);
});

describe("prediction and leaderboard API with PostgreSQL", () => {
  it("locks started overs, scores buckets, isolates scope, and serializes simultaneous submissions", async () => {
    const matchId = await createMatch();
    const [sameMatch, adjacent, distant, racing, upcoming] = await Promise.all([
      signup("Exact Fan"),
      signup("Adjacent Fan"),
      signup("Distant Fan"),
      signup("Concurrent Fan"),
      signup("Upcoming Fan"),
    ]);

      const exactPrediction = await predict(matchId, sameMatch, { bucket: "0-5" });
      const adjacentPrediction = await predict(matchId, adjacent, { bucket: "6-10" });
      const distantPrediction = await predict(matchId, distant, { bucket: "11+" });
      expect(exactPrediction.status).toBe(201);
      expect(adjacentPrediction.status).toBe(201);
      expect(distantPrediction.status).toBe(201);
      expect([exactPrediction, adjacentPrediction, distantPrediction].map((item) => item.body.overNumber)).toEqual([1, 1, 1]);

      const concurrent = await Promise.all(Array.from({ length: 8 }, () =>
        predict(matchId, racing, { bucket: "11+" }),
      ));
      expect(concurrent.filter((response) => response.status === 201)).toHaveLength(1);
      expect(concurrent.filter((response) => response.status === 409)).toHaveLength(7);
      expect(await prisma.prediction.count({ where: { userId: racing.id, matchId, overNumber: 1 } })).toBe(1);

      const unsupportedBucket = await predict(matchId, upcoming, { bucket: "ZERO_TO_FIVE" });
      expect(unsupportedBucket.status).toBe(400);

      await prisma.$transaction(async (tx) => {
        await tx.ball.create({
          data: {
            id: `${matchId}-wide-1`,
            matchId,
            seq: 1,
            cycleNumber: 1,
            innings: 1,
            overNumber: 1,
            ballNumber: 1,
            batterName: "Fixture Batter",
            bowlerName: "Fixture Bowler",
            batterRuns: 0,
            extraRuns: 1,
            totalRuns: 1,
            isLegal: false,
            isWicket: false,
            extraType: "WIDE",
          },
        });
        await tx.match.update({ where: { id: matchId }, data: { totalRuns: 1, lastSeq: 1 } });
      });

      expect((await predict(matchId, upcoming, { bucket: "0-5", overNumber: 1 })).status).toBe(409);
      const upcomingPrediction = await predict(matchId, upcoming, { bucket: "6-10" });
      expect(upcomingPrediction.status).toBe(201);
      expect(upcomingPrediction.body.overNumber).toBe(2);

      await prisma.$transaction(async (tx) => {
        await tx.ball.createMany({
          data: Array.from({ length: 5 }, (_, index) => ({
            id: `${matchId}-legal-${index + 1}`,
            matchId,
            seq: index + 2,
            cycleNumber: 1,
            innings: 1,
            overNumber: 1,
            ballNumber: index + 1,
            batterName: "Fixture Batter",
            bowlerName: "Fixture Bowler",
            batterRuns: 0,
            extraRuns: 0,
            totalRuns: 0,
            isLegal: true,
            isWicket: false,
            extraType: "NONE" as const,
          })),
        });
        await tx.match.update({ where: { id: matchId }, data: { legalBalls: 5, lastSeq: 6 } });
      });
      expect((await predict(matchId, upcoming, { bucket: "0-5", overNumber: 1 })).status).toBe(409);

      const otherMatch = await createMatch();
      expect((await predict(otherMatch, sameMatch, { bucket: "0-5" })).status).toBe(201);
      await prisma.match.update({ where: { id: matchId }, data: { currentInnings: 2, legalBalls: 0 } });
      expect((await predict(matchId, sameMatch, { bucket: "0-5" })).status).toBe(201);
      await prisma.match.update({ where: { id: matchId }, data: { currentInnings: 1, cycleNumber: 2, legalBalls: 0 } });
      expect((await predict(matchId, sameMatch, { bucket: "0-5" })).status).toBe(201);

      await prisma.match.update({
        where: { id: matchId },
        data: { currentInnings: 1, cycleNumber: 1, legalBalls: 5, lastSeq: 6 },
      });
      const random = vi.spyOn(Math, "random").mockReturnValue(0.24);
      try {
        const closingDelivery = await simulateDelivery(matchId);
        expect(closingDelivery.seq).toBe(7);
        expect(closingDelivery.isLegal).toBe(true);
      } finally {
        random.mockRestore();
      }

      const scored = await prisma.prediction.findMany({
        where: { matchId, cycleNumber: 1, innings: 1, overNumber: 1 },
      });
      const pointsByUser = new Map(scored.map(({ userId, points, status }) => [userId, { points, status }]));
      expect(pointsByUser.get(sameMatch.id)).toEqual({ points: 10, status: "SCORED" });
      expect(pointsByUser.get(adjacent.id)).toEqual({ points: 3, status: "SCORED" });
      expect(pointsByUser.get(distant.id)).toEqual({ points: 0, status: "SCORED" });
      expect(pointsByUser.get(racing.id)).toEqual({ points: 0, status: "SCORED" });
      expect(pointsByUser.get(upcoming.id)).toBeUndefined();
      const upcomingPersisted = await prisma.prediction.findFirst({
        where: { userId: upcoming.id, matchId, cycleNumber: 1, innings: 1, overNumber: 2 },
      });
      expect(upcomingPersisted?.status).toBe("PENDING");

      const leaderboard = await request(app).get(`/api/matches/${matchId}/leaderboard`);
      expect(leaderboard.status).toBe(200);
      const leaderboardPoints = new Map(leaderboard.body.map((row: { userId: string; points: number }) => [row.userId, row.points]));
      expect(leaderboardPoints.get(sameMatch.id)).toBe(10);
      expect(leaderboardPoints.get(adjacent.id)).toBe(3);
      expect(leaderboardPoints.get(distant.id)).toBe(0);

      const saved = await prisma.prediction.count({ where: { matchId } });
      expect(saved).toBe(7);
      expect(await prisma.prediction.count({ where: { userId: sameMatch.id, matchId: otherMatch } })).toBe(1);

      const myPredictions = await request(app)
        .get(`/api/matches/${matchId}/predictions/me`)
        .set("Authorization", `Bearer ${sameMatch.token}`);
      expect(myPredictions.status).toBe(200);
      expect(myPredictions.body.nextUnlockedOver).toBe(2);
      expect(myPredictions.body.predictions[0]).toMatchObject({
        overNumber: 1,
        status: "SCORED",
        points: 10,
      });

      await waitForCommentary(matchId, 7);
  }, 45000);
});
