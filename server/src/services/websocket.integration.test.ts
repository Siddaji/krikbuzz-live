import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { prisma } from "../config/prisma.js";
import { LiveWebSocket } from "./websocket.js";

type BallMessage = { type: "ball"; seq: number; ball: { matchId: string; seq: number } };
type Collector = { socket: WebSocket; messages: BallMessage[] };

describe("LiveWebSocket PostgreSQL integration", () => {
  let server: Server;
  let live: LiveWebSocket;
  let port: number;
  const sockets = new Set<WebSocket>();

  beforeAll(async () => {
    server = createServer();
    live = new LiveWebSocket(server, { heartbeatIntervalMs: 100 });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("WebSocket test server did not bind a TCP port");
    port = address.port;
  });

  afterEach(async () => {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    }
    await vi.waitFor(() => expect(live.connectionCount).toBe(0), { timeout: 5000, interval: 20 });
  });

  afterAll(async () => {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.terminate();
    }
    live.close();
    if (server.listening) {
      server.close();
      await once(server, "close");
    }
    await prisma.$disconnect();
  });

  function connect(matchId: string, since = 0): Collector {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`);
    sockets.add(socket);
    const messages: BallMessage[] = [];
    socket.on("message", (data) => {
      const event = JSON.parse(data.toString()) as BallMessage;
      if (event.type === "ball") messages.push(event);
    });
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    return { socket, messages };
  }

  async function waitForOpen(socket: WebSocket) {
    if (socket.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
  }

  async function waitForMessages(collector: Collector, count: number, timeout = 15000) {
    await vi.waitFor(() => expect(collector.messages).toHaveLength(count), { timeout, interval: 20 });
  }

  async function waitForAtLeast(collector: Collector, count: number, timeout = 15000) {
    await vi.waitFor(() => expect(collector.messages.length).toBeGreaterThanOrEqual(count), { timeout, interval: 20 });
  }

  async function waitForConnections(count: number) {
    await vi.waitFor(() => expect(live.connectionCount).toBe(count), { timeout: 5000, interval: 10 });
  }

  async function createMatch() {
    const id = `ws-${randomUUID()}`;
    await prisma.match.create({
      data: {
        id,
        title: "WebSocket integration fixture",
        teamA: "Home",
        teamB: "Away",
        battingTeam: "Home",
        bowlingTeam: "Away",
      },
    });
    return id;
  }

  async function persistRange(matchId: string, from: number, through: number) {
    await prisma.$transaction(async (tx) => {
      await tx.ball.createMany({
        data: Array.from({ length: through - from + 1 }, (_, offset) => {
          const seq = from + offset;
          return {
            id: `${matchId}-${seq}`,
            matchId,
            seq,
            cycleNumber: 1,
            innings: 1,
            overNumber: Math.floor((seq - 1) / 6) + 1,
            ballNumber: ((seq - 1) % 6) + 1,
            batterName: "Integration Batter",
            bowlerName: "Integration Bowler",
            batterRuns: 0,
            extraRuns: 0,
            totalRuns: 0,
            isLegal: true,
            isWicket: false,
            extraType: "NONE" as const,
          };
        }),
      });
      await tx.match.update({ where: { id: matchId }, data: { lastSeq: through } });
    }, { maxWait: 10000, timeout: 20000 });
    return prisma.ball.findMany({ where: { matchId, seq: { gte: from, lte: through } }, orderBy: { seq: "asc" } });
  }

  async function cleanupMatch(matchId: string) {
    await prisma.match.delete({ where: { id: matchId } });
  }

  it("isolates matches, supports multiple clients, and replays a reconnect before live deliveries", async () => {
    const homeMatch = await createMatch();
    const otherMatch = await createMatch();
    try {
      await persistRange(homeMatch, 1, 1);
      await persistRange(otherMatch, 1, 1);

      const primary = connect(homeMatch);
      const secondary = connect(homeMatch);
      const other = connect(otherMatch);
      await Promise.all([primary, secondary, other].map(({ socket }) => waitForOpen(socket)));
      await waitForConnections(3);
      await Promise.all([
        waitForMessages(primary, 1),
        waitForMessages(secondary, 1),
        waitForMessages(other, 1),
      ]);
      expect(primary.messages.map(({ seq }) => seq)).toEqual([1]);
      expect(secondary.messages.map(({ seq }) => seq)).toEqual([1]);
      expect(other.messages.map(({ seq }) => seq)).toEqual([1]);
      expect(primary.messages[0]?.ball.matchId).toBe(homeMatch);
      expect(other.messages[0]?.ball.matchId).toBe(otherMatch);

      secondary.socket.close();
      await vi.waitFor(() => expect(live.connectionCount).toBe(2), { timeout: 5000 });
      const missedBalls = await persistRange(homeMatch, 2, 3);
      for (const ball of missedBalls) live.broadcast(homeMatch, ball.seq, ball);
      await waitForMessages(primary, 3);

      const reconnected = connect(homeMatch, 1);
      await waitForOpen(reconnected.socket);
      await waitForConnections(3);
      await waitForMessages(reconnected, 2);
      expect(reconnected.messages.map(({ seq }) => seq)).toEqual([2, 3]);

      const nextBall = await persistRange(homeMatch, 4, 4);
      live.broadcast(homeMatch, nextBall[0]!.seq, nextBall[0]);
      await Promise.all([waitForMessages(primary, 4), waitForMessages(reconnected, 3)]);
      expect(primary.messages.map(({ seq }) => seq)).toEqual([1, 2, 3, 4]);
      expect(reconnected.messages.map(({ seq }) => seq)).toEqual([2, 3, 4]);
      expect(other.messages.map(({ seq }) => seq)).toEqual([1]);
    } finally {
      await cleanupMatch(homeMatch);
      await cleanupMatch(otherMatch);
    }
  }, 30000);

  it("delivers an uninterrupted ordered sequence when live updates race with historical replay", async () => {
    const matchId = await createMatch();
    try {
      const historyEnd = 1200;
      const finalSeq = 1220;
      await persistRange(matchId, 1, historyEnd);

      const collector = connect(matchId);
      await waitForOpen(collector.socket);
      await waitForConnections(1);
      const racingBalls = await persistRange(matchId, historyEnd + 1, finalSeq);
      for (const ball of racingBalls) live.broadcast(matchId, ball.seq, ball);

      await waitForAtLeast(collector, finalSeq, 30000);
      const received = collector.messages.map(({ seq }) => seq);
      const duplicates = received.length - new Set(received).size;
      const missing = Array.from({ length: finalSeq }, (_, index) => index + 1)
        .filter((seq) => !received.includes(seq));
      const orderingViolations = received.slice(1).filter((seq, index) => seq <= received[index]!);

      expect({ missing, duplicates, orderingViolations }).toEqual({
        missing: [],
        duplicates: 0,
        orderingViolations: [],
      });
    } finally {
      await cleanupMatch(matchId);
    }
  }, 45000);

  it("heartbeats active clients and terminates stale clients with connection cleanup", async () => {
    const matchId = await createMatch();
    try {
      const active = connect(matchId);
      await waitForOpen(active.socket);
      await waitForConnections(1);
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(active.socket.readyState).toBe(WebSocket.OPEN);
      expect(live.connectionCount).toBe(1);

      const stale = connect(matchId);
      await waitForOpen(stale.socket);
      await waitForConnections(2);
      (stale.socket as WebSocket & { _autoPong: boolean })._autoPong = false;
      await vi.waitFor(() => expect(stale.socket.readyState).toBe(WebSocket.CLOSED), {
        timeout: 3000,
        interval: 20,
      });
      await waitForConnections(1);

      active.socket.close();
      await waitForConnections(0);
    } finally {
      await cleanupMatch(matchId);
    }
  }, 15000);
});
