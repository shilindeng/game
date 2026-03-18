import cors from "@fastify/cors";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import Fastify from "fastify";
import type {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents
} from "@wechat-game/protocol";
import { Server as SocketIOServer } from "socket.io";
import { readServerConfig } from "./config.js";
import { GuestSessionStore, registerGuestRoutes } from "./routes/guest.js";
import { MemoryRoomStore } from "./rooms/memory-room-store.js";
import { registerSocketHandlers } from "./socket/register-socket-handlers.js";

interface SocketData {
  roomId?: string;
  playerId?: string;
}

const ROOM_PRUNE_INTERVAL_MS = 60_000;
const ROOM_INACTIVE_TTL_MS = 10 * 60_000;
const GUEST_SESSION_TTL_MS = 24 * 60 * 60_000;
const STORE_FLUSH_DEBOUNCE_MS = 1200;

function resolveRuntimePath(filename: string): string {
  const runtimeRoot = process.env.WECHAT_GAME_RUNTIME_DIR?.trim() || ".runtime";
  const absoluteRoot = resolve(process.cwd(), runtimeRoot);
  mkdirSync(absoluteRoot, { recursive: true });
  return join(absoluteRoot, filename);
}

async function bootstrap(): Promise<void> {
  const app = Fastify({
    logger: true
  });
  const config = readServerConfig();
  const guestSessions = new GuestSessionStore({
    persistenceFilePath: resolveRuntimePath("guest-sessions.json"),
    flushDebounceMs: STORE_FLUSH_DEBOUNCE_MS,
  });
  const roomStore = new MemoryRoomStore((entry) => {
    app.log[entry.level](
      {
        roomId: entry.roomId,
        action: entry.action,
        playerId: entry.playerId,
        phase: entry.phase,
        currentTurnPlayerId: entry.currentTurnPlayerId,
        actionDeadlineAt: entry.actionDeadlineAt,
        bidding: entry.bidding,
        currentRound: entry.currentRound,
        updatedAt: entry.updatedAt,
        onlineHumanCount: entry.onlineHumanCount,
        totalPlayerCount: entry.totalPlayerCount,
        vacantSince: entry.vacantSince,
        details: entry.details,
      },
      entry.message
    );
  }, {
    persistenceFilePath: resolveRuntimePath("rooms.json"),
    flushDebounceMs: STORE_FLUSH_DEBOUNCE_MS,
  });
  app.log.info(
    {
      roomStore: roomStore.getDebugState(),
      guestSessionStore: guestSessions.getDebugState(),
    },
    "runtime stores initialized"
  );

  await app.register(cors, {
    origin: true,
    credentials: true
  });
  await registerGuestRoutes(app, guestSessions);

  app.get("/healthz", async () => ({
    ok: true,
    service: "wechat-game-server",
    timestamp: Date.now(),
    roomCount: roomStore.getDebugState().roomCount,
    sessionCount: guestSessions.getDebugState().sessionCount,
  }));

  app.get("/debug/state", async () => ({
    ok: true,
    timestamp: Date.now(),
    rooms: roomStore.getDebugState(),
    roomEntries: roomStore.getRoomDebugStates(),
    sessions: guestSessions.getDebugState(),
  }));

  const io = new SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >(app.server, {
    cors: {
      origin: true,
      credentials: true
    }
  });

  io.on("connection", (socket) => {
    app.log.info({ socketId: socket.id }, "socket connected");
    registerSocketHandlers(io, socket, roomStore, guestSessions, app.log);
  });

  const pruneTimer = setInterval(() => {
    const prunedRoomIds = roomStore.pruneInactiveRooms(ROOM_INACTIVE_TTL_MS);
    const prunedGuestSessionTokens = guestSessions.pruneExpiredSessions(GUEST_SESSION_TTL_MS);
    if (prunedRoomIds.length > 0) {
      app.log.info(
        {
          prunedRoomIds,
          prunedCount: prunedRoomIds.length,
          inactiveTtlMs: ROOM_INACTIVE_TTL_MS,
        },
        "inactive rooms pruned"
      );
    }
    if (prunedGuestSessionTokens.length > 0) {
      app.log.info(
        {
          prunedGuestSessionCount: prunedGuestSessionTokens.length,
          guestSessionTtlMs: GUEST_SESSION_TTL_MS,
        },
        "expired guest sessions pruned"
      );
    }
  }, ROOM_PRUNE_INTERVAL_MS);
  pruneTimer.unref();

  app.addHook("onClose", async () => {
    clearInterval(pruneTimer);
    roomStore.dispose();
    guestSessions.dispose();
    await io.close();
  });

  await app.listen({
    host: config.host,
    port: config.port
  });
  app.log.info({ host: config.host, port: config.port }, "server started");
}

void bootstrap();
