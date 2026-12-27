import { createServer } from "node:http";
import { app } from "./app.js";
import { env } from "./config/env.js";
import { LiveWebSocket } from "./services/websocket.js";
import { setLiveWebSocket } from "./routes/matches.js";
import { setEngagementWebSocket } from "./routes/engagement.js";
import { setLiveDataWebSocket } from "./routes/live.js";
import { ensureDemoMatch, simulateDelivery } from "./services/simulator.js";
import { prisma } from "./config/prisma.js";

const server = createServer(app);
const liveWebSocket = new LiveWebSocket(server);
setLiveWebSocket(liveWebSocket);
setEngagementWebSocket(liveWebSocket);
setLiveDataWebSocket(liveWebSocket);

server.listen(env.PORT, () => console.log(`KRiKBUZZ LIVE API listening on port ${env.PORT}`));

let simulatorRunning = false;
async function runSimulator() {
  if (simulatorRunning) return;
  simulatorRunning = true;
  try {
    await ensureDemoMatch();
    const ball = await simulateDelivery("demo");
    liveWebSocket.broadcast("demo", ball.seq, ball);
  } catch (error) {
    console.error("Simulator delivery failed", error);
  } finally {
    simulatorRunning = false;
  }
}

void runSimulator();
const simulator = setInterval(runSimulator, env.SIMULATOR_INTERVAL_MS);
simulator.unref();

async function shutdown() {
  clearInterval(simulator);
  liveWebSocket.close();
  await prisma.$disconnect();
  server.close(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
