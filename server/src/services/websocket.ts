import type { Server as HttpServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { prisma } from "../config/prisma.js";

type LiveSocket = WebSocket & { isAlive: boolean; matchId: string; lastSeq: number };

export class LiveWebSocket {
  private wss: WebSocketServer;
  private replayLock = Promise.resolve();

  constructor(server: HttpServer) {
    this.wss = new WebSocketServer({ server, path: "/ws" });
    this.wss.on("connection", (socket: LiveSocket, request) => {
      const url = new URL(request.url ?? "", "http://localhost");
      socket.matchId = url.searchParams.get("matchId") ?? "demo";
      socket.lastSeq = Math.max(0, Number.parseInt(url.searchParams.get("since") ?? "0", 10) || 0);
      socket.isAlive = true;
      socket.on("pong", () => { socket.isAlive = true; });
      socket.on("close", () => { socket.matchId = ""; });
      void this.connectWithReplay(socket);
    });

    const interval = setInterval(() => {
      for (const socket of this.wss.clients as Set<LiveSocket>) {
        if (socket.isAlive === false) { socket.terminate(); continue; }
        socket.isAlive = false;
        socket.ping();
      }
    }, 30000);
    interval.unref();
  }

  private async connectWithReplay(socket: LiveSocket) {
    await this.withReplayLock(async () => {
      const balls = await prisma.ball.findMany({
        where: { matchId: socket.matchId, seq: { gt: socket.lastSeq ?? 0 } },
        orderBy: { seq: "asc" },
      });
      for (const ball of balls) {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "ball", seq: ball.seq, ball }));
      }
    });
  }

  private async withReplayLock<T>(action: () => Promise<T>): Promise<T> {
    const previous = this.replayLock;
    let release!: () => void;
    this.replayLock = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await action();
    } finally {
      release();
    }
  }

  broadcast(matchId: string, seq: number, ball: unknown) {
    void this.withReplayLock(async () => {
      const payload = JSON.stringify({ type: "ball", seq, ball });
      for (const socket of this.wss.clients as Set<LiveSocket>) {
        if (socket.matchId === matchId && socket.readyState === WebSocket.OPEN) {
          socket.send(payload);
          socket.lastSeq = seq;
        }
      }
    });
  }

  broadcastChat(matchId: string, message: unknown) {
    void this.withReplayLock(async () => {
      const payload = JSON.stringify({ type: "chat", matchId, message });
      for (const socket of this.wss.clients as Set<LiveSocket>) {
        if (socket.matchId === matchId && socket.readyState === WebSocket.OPEN) socket.send(payload);
      }
    });
  }

  close() {
    this.wss.close();
  }
}
