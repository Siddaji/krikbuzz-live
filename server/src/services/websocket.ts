import type { Server as HttpServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { prisma } from "../config/prisma.js";

type LiveSocket = WebSocket & { isAlive: boolean };
type ClientState = {
  socket: LiveSocket;
  matchId: string;
  lastSeq: number;
  mode: "replaying" | "live";
  bufferedSeqs: Set<number>;
  pendingLive: Map<number, unknown>;
  catchingUp: boolean;
};

type WebSocketOptions = { heartbeatIntervalMs?: number };
type ReplaySnapshot = {
  exists: boolean;
  highWater: number;
  balls: Awaited<ReturnType<typeof prisma.ball.findMany>>;
};

export class LiveWebSocket {
  private readonly wss: WebSocketServer;
  private readonly clients = new Map<LiveSocket, ClientState>();
  private readonly replayReads = new Map<string, Promise<ReplaySnapshot>>();
  private readonly heartbeat: ReturnType<typeof setInterval>;

  constructor(server: HttpServer, options: WebSocketOptions = {}) {
    this.wss = new WebSocketServer({ server, path: "/ws" });
    this.wss.on("connection", (socket: LiveSocket, request) => {
      const url = new URL(request.url ?? "", "http://localhost");
      const matchId = url.searchParams.get("matchId") ?? "demo";
      const sinceParam = url.searchParams.get("since") ?? "0";
      const since = Number(sinceParam);
      if (!Number.isSafeInteger(since) || since < 0 || !matchId) {
        socket.close(1008, "Invalid matchId or sequence cursor");
        return;
      }

      const state: ClientState = {
        socket,
        matchId,
        lastSeq: since,
        mode: "replaying",
        bufferedSeqs: new Set(),
        pendingLive: new Map(),
        catchingUp: false,
      };
      socket.isAlive = true;
      this.clients.set(socket, state);
      socket.on("pong", () => { socket.isAlive = true; });
      socket.on("close", () => this.clients.delete(socket));
      socket.on("error", (error) => {
        console.error("WebSocket client error", error);
        this.clients.delete(socket);
      });
      void this.connectWithReplay(state).catch((error: unknown) => {
        console.error(`WebSocket replay failed for match ${state.matchId}`, error);
        socket.close(1011, "Unable to replay match deliveries");
        this.clients.delete(socket);
      });
    });

    this.heartbeat = setInterval(() => {
      for (const [socket] of this.clients) {
        if (socket.isAlive === false) {
          this.clients.delete(socket);
          socket.terminate();
          continue;
        }
        socket.isAlive = false;
        socket.ping((error?: Error) => {
          if (error) {
            this.clients.delete(socket);
            socket.terminate();
          }
        });
      }
    }, options.heartbeatIntervalMs ?? 30000);
    this.heartbeat.unref();
  }

  get connectionCount() {
    return this.clients.size;
  }

  private async connectWithReplay(state: ClientState) {
    const snapshot = await this.loadThrough(state.matchId, state.lastSeq);
    if (!snapshot.exists) {
      state.socket.close(1008, "Unknown match");
      this.clients.delete(state.socket);
      return;
    }

    state.lastSeq = Math.min(state.lastSeq, snapshot.highWater);
    this.sendBalls(state, snapshot.balls);

    while (state.socket.readyState === WebSocket.OPEN) {
      if (state.bufferedSeqs.size === 0) {
        state.mode = "live";
        return;
      }
      let highestBuffered = 0;
      for (const seq of state.bufferedSeqs) highestBuffered = Math.max(highestBuffered, seq);
      const catchup = await this.loadThrough(state.matchId, state.lastSeq, highestBuffered);
      this.sendBalls(state, catchup.balls);
      for (const seq of state.bufferedSeqs) {
        if (seq <= state.lastSeq) state.bufferedSeqs.delete(seq);
      }
    }
  }

  private async loadThrough(matchId: string, afterSeq: number, requestedHighWater?: number) {
    const key = `${matchId}:${afterSeq}:${requestedHighWater ?? "current"}`;
    const existing = this.replayReads.get(key);
    if (existing) return existing;

    const read = (async (): Promise<ReplaySnapshot> => {
      const match = await prisma.match.findUnique({ where: { id: matchId }, select: { lastSeq: true } });
      if (!match) return { exists: false, highWater: 0, balls: [] };
      const highWater = requestedHighWater === undefined ? match.lastSeq : Math.min(match.lastSeq, requestedHighWater);
      const balls = await prisma.ball.findMany({
        where: { matchId, seq: { gt: afterSeq, lte: highWater } },
        orderBy: { seq: "asc" },
      });
      return { exists: true, highWater, balls };
    })();
    this.replayReads.set(key, read);
    void read.then(
      () => { if (this.replayReads.get(key) === read) this.replayReads.delete(key); },
      () => { if (this.replayReads.get(key) === read) this.replayReads.delete(key); },
    );
    return read;
  }

  private sendBalls(state: ClientState, balls: Array<{ seq: number } & Record<string, unknown>>) {
    for (const ball of balls) {
      if (state.socket.readyState !== WebSocket.OPEN) return;
      if (ball.seq <= state.lastSeq) continue;
      this.sendBall(state, ball.seq, ball);
    }
  }

  private sendBall(state: ClientState, seq: number, ball: unknown) {
    if (state.socket.readyState !== WebSocket.OPEN || seq <= state.lastSeq) return;
    state.socket.send(JSON.stringify({ type: "ball", seq, sentAt: Date.now(), ball }));
    state.lastSeq = seq;
  }

  private flushLive(state: ClientState) {
    if (state.mode !== "live" || state.catchingUp || state.socket.readyState !== WebSocket.OPEN) return;
    while (state.pendingLive.has(state.lastSeq + 1)) {
      const seq = state.lastSeq + 1;
      const ball = state.pendingLive.get(seq);
      state.pendingLive.delete(seq);
      this.sendBall(state, seq, ball);
    }
    if (state.pendingLive.size === 0) return;

    let highWater = 0;
    for (const seq of state.pendingLive.keys()) highWater = Math.max(highWater, seq);
    state.catchingUp = true;
    void this.loadThrough(state.matchId, state.lastSeq, highWater)
      .then((catchup) => {
        if (!catchup.exists) throw new Error(`Match ${state.matchId} disappeared during live catch-up`);
        this.sendBalls(state, catchup.balls);
        for (const seq of state.pendingLive.keys()) {
          if (seq <= state.lastSeq) state.pendingLive.delete(seq);
        }
      })
      .catch((error: unknown) => {
        console.error(`WebSocket delivery failed for match ${state.matchId}`, error);
        state.socket.close(1011, "Unable to deliver match update");
        this.clients.delete(state.socket);
      })
      .finally(() => {
        state.catchingUp = false;
        this.flushLive(state);
      });
  }

  broadcast(matchId: string, seq: number, ball: unknown) {
    if (!Number.isSafeInteger(seq) || seq < 1) {
      console.error(`Ignoring invalid WebSocket sequence for match ${matchId}: ${seq}`);
      return;
    }
    for (const state of this.clients.values()) {
      if (state.matchId !== matchId || state.socket.readyState !== WebSocket.OPEN) continue;
      if (state.mode === "replaying") {
        state.bufferedSeqs.add(seq);
      } else if (seq > state.lastSeq) {
        state.pendingLive.set(seq, ball);
        this.flushLive(state);
      }
    }
  }

  broadcastChat(matchId: string, message: unknown) {
    const payload = JSON.stringify({ type: "chat", matchId, message });
    for (const state of this.clients.values()) {
      if (state.matchId === matchId && state.socket.readyState === WebSocket.OPEN) {
        state.socket.send(payload);
      }
    }
  }

  broadcastLiveUpdate(matchId: string, update: { kind: "match_info" | "scorecard"; data: unknown }) {
    const payload = JSON.stringify({
      type: "live_update",
      matchId,
      kind: update.kind,
      data: update.data,
      sentAt: Date.now(),
    });
    for (const state of this.clients.values()) {
      if (state.matchId === matchId && state.socket.readyState === WebSocket.OPEN) {
        state.socket.send(payload);
      }
    }
  }

  close() {
    clearInterval(this.heartbeat);
    for (const [socket] of this.clients) socket.close(1001, "Server shutting down");
    this.clients.clear();
    this.wss.close();
  }
}
