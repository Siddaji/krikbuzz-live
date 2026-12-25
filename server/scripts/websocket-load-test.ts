import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { env } from "../src/config/env.js";
import { prisma } from "../src/config/prisma.js";

type BallFrame = { type: "ball"; seq: number; sentAt: number };
type ReceivedBall = { seq: number; latencyMs: number };
type ClientRun = { received: ReceivedBall[]; socket?: WebSocket; lastSeq: number; connected: boolean };
let activeConnections = 0;
let serverClockOffsetMs = 0;

const clientCount = Number(process.env.WS_LOAD_CLIENTS ?? 50);
const durationMs = Number(process.env.WS_LOAD_DURATION_MS ?? 65000);
const reconnectCount = Number(process.env.WS_LOAD_RECONNECT_COUNT ?? 5);
const baseUrl = process.env.WS_LOAD_URL ?? `ws://127.0.0.1:${env.PORT}/ws`;

function openClient(client: ClientRun, matchId: string, since: number): Promise<void> {
  const url = new URL(baseUrl);
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(since));
  const socket = new WebSocket(url);
  client.socket = socket;

  socket.on("message", (raw) => {
    let frame: BallFrame;
    try {
      frame = JSON.parse(raw.toString()) as BallFrame;
    } catch (error) {
      console.error("Ignoring malformed WebSocket frame", error);
      return;
    }
    if (frame.type !== "ball" || !Number.isSafeInteger(frame.seq) || !Number.isFinite(frame.sentAt)) return;
    client.received.push({ seq: frame.seq, latencyMs: Date.now() - frame.sentAt + serverClockOffsetMs });
    client.lastSeq = Math.max(client.lastSeq, frame.seq);
  });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error("WebSocket connection timed out after 10 seconds"));
    }, 10000);
    socket.once("open", () => {
      clearTimeout(timer);
      client.connected = true;
      activeConnections += 1;
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once("close", () => {
      if (client.connected) {
        client.connected = false;
        activeConnections -= 1;
      }
    });
  });
}

async function closeClient(client: ClientRun) {
  const socket = client.socket;
  if (!socket || socket.readyState === WebSocket.CLOSED) return;
  if (socket.readyState === WebSocket.CONNECTING) {
    socket.terminate();
    return;
  }
  await new Promise<void>((resolve) => {
    socket.once("close", () => resolve());
    socket.close(1000, "Load test reconnect");
    setTimeout(() => {
      if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
      resolve();
    }, 2000).unref();
  });
  client.socket = undefined;
}

function percentile(values: number[], value: number) {
  if (values.length === 0) return 0;
  return values[Math.ceil((value / 100) * values.length) - 1] ?? 0;
}

async function calibrateServerClock() {
  const healthUrl = process.env.WS_LOAD_HEALTH_URL ?? `http://127.0.0.1:${env.PORT}/api/health`;
  const offsets: Array<{ offset: number; roundTripMs: number }> = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const requestStartedAt = Date.now();
    const response = await fetch(healthUrl);
    if (!response.ok) throw new Error(`Health check failed with HTTP ${response.status}`);
    const body = await response.json() as { timestamp?: string };
    const responseReceivedAt = Date.now();
    if (!body.timestamp) throw new Error("Health response did not include its server timestamp");
    const serverTime = Date.parse(body.timestamp);
    offsets.push({
      offset: serverTime - ((requestStartedAt + responseReceivedAt) / 2),
      roundTripMs: responseReceivedAt - requestStartedAt,
    });
  }
  offsets.sort((left, right) => left.roundTripMs - right.roundTripMs);
  return offsets[0]!;
}

async function run() {
  if (!Number.isInteger(clientCount) || clientCount !== 50) {
    throw new Error("Competition load test requires exactly 50 clients (WS_LOAD_CLIENTS=50)");
  }
  if (!Number.isFinite(durationMs) || durationMs < 60000) {
    throw new Error("Load test duration must be at least 60000 milliseconds");
  }

  const match = await prisma.match.findUnique({ where: { id: "demo" }, select: { lastSeq: true } });
  if (!match) throw new Error('Match "demo" does not exist; start the backend simulator first');
  const clockCalibration = await calibrateServerClock();
  serverClockOffsetMs = clockCalibration.offset;
  const startingSeq = match.lastSeq;
  const clients: ClientRun[] = Array.from({ length: clientCount }, () => ({
    received: [],
    lastSeq: startingSeq,
    connected: false,
  }));
  let connectionAttempts = 0;
  let connectionSuccesses = 0;
  let reconnectAttempts = 0;
  let replacementConnections = 0;

  try {
    const initialConnections = clients.map(async (client) => {
      connectionAttempts += 1;
      try {
        await openClient(client, "demo", startingSeq);
        connectionSuccesses += 1;
      } catch (error) {
        console.error("Initial client connection failed", error);
      }
    });
    await Promise.all(initialConnections);
    const startedAt = Date.now();
    let minimumConcurrentClients = activeConnections;
    let maximumConcurrentClients = activeConnections;
    const connectionSampler = setInterval(() => {
      minimumConcurrentClients = Math.min(minimumConcurrentClients, activeConnections);
      maximumConcurrentClients = Math.max(maximumConcurrentClients, activeConnections);
    }, 100);

    const reconnects = (async () => {
      const reconnectsToRun = Math.min(reconnectCount, clientCount);
      for (let index = 0; index < reconnectsToRun; index += 1) {
        await sleep(Math.max(1000, Math.floor(durationMs / (reconnectsToRun + 1))));
        const client = clients[index]!;
        const replacement: ClientRun = { received: [], lastSeq: client.lastSeq, connected: false };
        connectionAttempts += 1;
        try {
          await openClient(replacement, "demo", replacement.lastSeq);
          connectionSuccesses += 1;
          replacementConnections += 1;
        } catch (error) {
          console.error("Replacement client connection failed", error);
          continue;
        }
        await closeClient(client);
        await sleep(1500);
        connectionAttempts += 1;
        reconnectAttempts += 1;
        try {
          await openClient(client, "demo", client.lastSeq);
          connectionSuccesses += 1;
        } catch (error) {
          console.error("Reconnect failed", error);
        }
        await closeClient(replacement);
      }
    })();

    await Promise.all([reconnects, sleep(Math.max(0, durationMs - (Date.now() - startedAt)))]);
    const finishedAt = Date.now();
    clearInterval(connectionSampler);
    minimumConcurrentClients = Math.min(minimumConcurrentClients, activeConnections);
    maximumConcurrentClients = Math.max(maximumConcurrentClients, activeConnections);
    await Promise.all(clients.map(closeClient));

    const endMatch = await prisma.match.findUnique({ where: { id: "demo" }, select: { lastSeq: true } });
    if (!endMatch) throw new Error('Match "demo" disappeared during load test');
    const generatedBalls = await prisma.ball.findMany({
      where: { matchId: "demo", seq: { gt: startingSeq, lte: endMatch.lastSeq } },
      orderBy: { seq: "asc" },
      select: { seq: true },
    });
    const expectedSeqs = Array.from({ length: endMatch.lastSeq - startingSeq }, (_, index) => startingSeq + index + 1);
    const generatedSeqs = new Set(generatedBalls.map(({ seq }) => seq));
    const missingFromDatabase = expectedSeqs.filter((seq) => !generatedSeqs.has(seq));
    const expectedPairs = expectedSeqs.length * clientCount;
    let missingMessages = 0;
    let duplicateMessages = 0;
    let orderingViolations = 0;
    let receivedPairs = 0;
    const latencies: number[] = [];

    for (const client of clients) {
      const seen = new Set<number>();
      let previousSeq = startingSeq;
      for (const message of client.received) {
        latencies.push(message.latencyMs);
        if (seen.has(message.seq)) duplicateMessages += 1;
        else {
          seen.add(message.seq);
          receivedPairs += 1;
        }
        if (message.seq <= previousSeq) orderingViolations += 1;
        previousSeq = message.seq;
      }
      for (const seq of expectedSeqs) {
        if (!seen.has(seq)) missingMessages += 1;
      }
    }

    latencies.sort((left, right) => left - right);
    const result = {
      targetClients: clientCount,
      durationSeconds: Number(((finishedAt - startedAt) / 1000).toFixed(2)),
      minimumConcurrentClients,
      maximumConcurrentClients,
      connectionAttempts,
      successfulConnections: connectionSuccesses,
      connectionSuccessRatePercent: Number(((connectionSuccesses / connectionAttempts) * 100).toFixed(2)),
      uniqueDeliveriesGenerated: expectedSeqs.length,
      generatedDatabaseSequenceGaps: missingFromDatabase.length,
      clientDeliveryPairsReceived: receivedPairs,
      clientDeliveryPairsExpected: expectedPairs,
      deliverySuccessRatePercent: expectedPairs === 0 ? 0 : Number(((receivedPairs / expectedPairs) * 100).toFixed(4)),
      averageSendToReceiveLatencyMs: latencies.length === 0
        ? 0
        : Number((latencies.reduce((sum, latency) => sum + latency, 0) / latencies.length).toFixed(2)),
      p95SendToReceiveLatencyMs: percentile(latencies, 95),
      maximumSendToReceiveLatencyMs: latencies.length === 0 ? 0 : latencies[latencies.length - 1],
      negativeLatencySamples: latencies.filter((latency) => latency < 0).length,
      serverClockOffsetMs: Number(serverClockOffsetMs.toFixed(2)),
      clockCalibrationRoundTripMs: clockCalibration.roundTripMs,
      deliveriesWithinOneSecond: latencies.filter((latency) => latency <= 1000).length,
      missingMessages,
      duplicateMessages,
      orderingViolations,
      reconnectAttempts,
      replacementConnections,
    };
    console.log(JSON.stringify(result, null, 2));

    if (
      result.durationSeconds < 60 ||
      result.uniqueDeliveriesGenerated === 0 ||
      connectionSuccesses < clientCount ||
      result.generatedDatabaseSequenceGaps > 0 ||
      missingMessages > 0 ||
      duplicateMessages > 0 ||
      orderingViolations > 0 ||
      result.deliveriesWithinOneSecond !== receivedPairs
    ) {
      process.exitCode = 1;
    }
  } finally {
    await Promise.all(clients.map(closeClient));
    await prisma.$disconnect();
  }
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
  void prisma.$disconnect();
});
