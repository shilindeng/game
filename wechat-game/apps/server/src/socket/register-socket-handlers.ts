import type {
  ActionAck,
  BidLandlordPayload,
  ClientToServerEvents,
  InterServerEvents,
  HintAck,
  JoinRoomAck,
  JoinRoomPayload,
  PassTurnPayload,
  PlayCardsPayload,
  QuickVoiceAck,
  QuickVoicePayload,
  ReplayAck,
  ReconnectRestoreAck,
  ReconnectRestorePayload,
  RequestHintPayload,
  RequestReplayPayload,
  RoomSnapshot,
  ServerToClientEvents
} from "@wechat-game/protocol";
import type { FastifyBaseLogger } from "fastify";
import type { Server, Socket } from "socket.io";
import { GuestSessionStore } from "../routes/guest.js";
import { MemoryRoomStore } from "../rooms/memory-room-store.js";

interface SocketData {
  roomId?: string;
  playerId?: string;
}

type TypedServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

type TypedSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

const QUICK_VOICE_WINDOW_MS = 10_000;
const QUICK_VOICE_MAX_PER_WINDOW = 4;
const QUICK_VOICE_MUTE_MS = 15_000;
const quickVoiceRateMap = new Map<
  string,
  {
    windowStartedAt: number;
    count: number;
    mutedUntil: number;
  }
>();

function requireRoomAndPlayer(
  socket: TypedSocket,
  roomStore: MemoryRoomStore
): { room: NonNullable<ReturnType<MemoryRoomStore["get"]>>; playerId: string } | undefined {
  const roomId = socket.data.roomId;
  const playerId = socket.data.playerId;
  if (!roomId || !playerId) {
    return undefined;
  }
  const room = roomStore.get(roomId);
  if (!room) {
    return undefined;
  }
  return { room, playerId };
}

export function registerSocketHandlers(
  io: TypedServer,
  socket: TypedSocket,
  roomStore: MemoryRoomStore,
  guestSessions: GuestSessionStore,
  logger: FastifyBaseLogger
): void {
  const remoteAddress =
    socket.handshake.address ??
    (typeof socket.handshake.headers["x-forwarded-for"] === "string"
      ? socket.handshake.headers["x-forwarded-for"]
      : "unknown");
  socket.on("join_room", (payload: JoinRoomPayload, ack?: (response: JoinRoomAck) => void) => {
    const guestSession = guestSessions.touchSession(payload.sessionToken);
    if (!guestSession) {
      logger.warn(
        {
          action: "join_room",
          socketId: socket.id,
          remoteAddress,
          requestedRoomId: payload.roomId,
          playerId: payload.playerId,
          code: payload.sessionToken ? "SESSION_INVALID" : "AUTH_REQUIRED",
        },
        "join room rejected by auth"
      );
      ack?.({
        ok: false,
        code: payload.sessionToken ? "SESSION_INVALID" : "AUTH_REQUIRED",
        message: payload.sessionToken ? "Session token is invalid." : "Session token is required.",
      });
      return;
    }

    const normalizedPayload: JoinRoomPayload = {
      ...payload,
      nickname: guestSession.nickname,
    };
    const room = roomStore.getOrCreate(payload.roomId);
    room.setBroadcaster((snapshot, reason) => emitRoomSnapshot(io, room.roomId, snapshot, reason));
    const result = room.join(normalizedPayload, socket.id);

    if (!result.ok || !result.roomId || !result.playerId || !result.snapshot) {
      logRoomEvent(logger, "warn", room, "join room rejected", {
        action: "join_room",
        socketId: socket.id,
        remoteAddress,
        requestedRoomId: payload.roomId,
        playerId: payload.playerId,
        code: result.code ?? "JOIN_FAILED",
        message: result.message ?? "Failed to join room",
      });
      ack?.({
        ok: false,
        code: result.code ?? "JOIN_FAILED",
        message: result.message ?? "Failed to join room"
      });
      return;
    }

    socket.join(result.roomId);
    socket.data.roomId = result.roomId;
    socket.data.playerId = result.playerId;

    const viewerSnapshot = room.buildSnapshot(result.playerId);
    ack?.({
      ok: true,
      roomId: result.roomId,
      playerId: result.playerId,
      reconnectToken: result.reconnectToken,
      snapshot: viewerSnapshot
    });

    logRoomEvent(logger, "info", room, "join room accepted", {
      action: "join_room",
      socketId: socket.id,
      remoteAddress,
      playerId: result.playerId,
      roomId: result.roomId,
      reusedSession: Boolean(payload.playerId),
      guestNickname: guestSession.nickname,
    });

    emitRoomSnapshot(io, result.roomId, room.buildSnapshot(), "player_joined");
  });

  socket.on("play_cards", (payload: PlayCardsPayload, ack?: (response: ActionAck) => void) => {
    const info = requireRoomAndPlayer(socket, roomStore);
    if (!info) {
      ack?.({ ok: false, code: "ROOM_NOT_FOUND", message: "Room not found or session expired" });
      return;
    }
    if (payload.roomId !== socket.data.roomId) {
      ack?.({ ok: false, code: "ROOM_MISMATCH", message: "Room mismatch" });
      return;
    }

    const cached = info.room.getCachedClientActionAck(info.playerId, "play_cards", payload.clientActionId);
    if (cached) {
      ack?.({
        ...cached,
        snapshot: cached.ok ? info.room.buildSnapshot(info.playerId) : undefined,
      });
      logRoomEvent(logger, "info", info.room, "play cards deduplicated", {
        action: "play_cards",
        playerId: info.playerId,
        clientActionId: payload.clientActionId,
      });
      return;
    }

    const result = info.room.handlePlayCards(info.playerId, payload.cards);
    info.room.rememberClientActionAck(info.playerId, "play_cards", payload.clientActionId, {
      ok: result.ok,
      code: result.code,
      message: result.message,
      roomId: result.roomId,
      actionId: result.actionId,
    });
    if (!result.ok) {
      logRoomEvent(logger, "warn", info.room, "play cards rejected", {
        action: "play_cards",
        playerId: info.playerId,
        cardCount: payload.cards.length,
        clientActionId: payload.clientActionId,
        code: result.code ?? "PLAY_REJECTED",
        message: result.message ?? "Play cards rejected",
      });
      ack?.(result);
      socket.emit("action_rejected", {
        roomId: payload.roomId,
        action: "play_cards",
        code: result.code ?? "PLAY_REJECTED",
        message: result.message ?? "Play cards rejected",
        actionId: result.actionId,
        serverTime: Date.now()
      });
      return;
    }

    const viewerSnapshot = info.room.buildSnapshot(info.playerId);
    ack?.({
      ...result,
      snapshot: viewerSnapshot
    });

    logRoomEvent(logger, "info", info.room, "play cards accepted", {
      action: "play_cards",
      playerId: info.playerId,
      cardCount: payload.cards.length,
      clientActionId: payload.clientActionId,
      actionId: result.actionId,
    });

    emitRoomSnapshot(io, payload.roomId, info.room.buildSnapshot(), "play_cards");
  });

  socket.on("bid_landlord", (payload: BidLandlordPayload, ack?: (response: ActionAck) => void) => {
    const info = requireRoomAndPlayer(socket, roomStore);
    if (!info) {
      ack?.({ ok: false, code: "ROOM_NOT_FOUND", message: "Room not found or session expired" });
      return;
    }
    if (payload.roomId !== socket.data.roomId) {
      ack?.({ ok: false, code: "ROOM_MISMATCH", message: "Room mismatch" });
      return;
    }

    const cached = info.room.getCachedClientActionAck(info.playerId, "bid_landlord", payload.clientActionId);
    if (cached) {
      ack?.({
        ...cached,
        snapshot: cached.ok ? info.room.buildSnapshot(info.playerId) : undefined,
      });
      logRoomEvent(logger, "info", info.room, "bid landlord deduplicated", {
        action: "bid_landlord",
        playerId: info.playerId,
        clientActionId: payload.clientActionId,
      });
      return;
    }

    const result = info.room.handleBidLandlord(info.playerId, payload.bid);
    info.room.rememberClientActionAck(info.playerId, "bid_landlord", payload.clientActionId, {
      ok: result.ok,
      code: result.code,
      message: result.message,
      roomId: result.roomId,
      actionId: result.actionId,
    });
    if (!result.ok) {
      logRoomEvent(logger, "warn", info.room, "bid landlord rejected", {
        action: "bid_landlord",
        playerId: info.playerId,
        bid: payload.bid,
        clientActionId: payload.clientActionId,
        code: result.code ?? "BID_REJECTED",
        message: result.message ?? "Bid landlord rejected",
      });
      ack?.(result);
      socket.emit("action_rejected", {
        roomId: payload.roomId,
        action: "bid_landlord",
        code: result.code ?? "BID_REJECTED",
        message: result.message ?? "Bid landlord rejected",
        actionId: result.actionId,
        serverTime: Date.now(),
      });
      return;
    }

    const viewerSnapshot = info.room.buildSnapshot(info.playerId);
    ack?.({
      ...result,
      snapshot: viewerSnapshot,
    });

    logRoomEvent(logger, "info", info.room, "bid landlord accepted", {
      action: "bid_landlord",
      playerId: info.playerId,
      bid: payload.bid,
      clientActionId: payload.clientActionId,
      actionId: result.actionId,
    });

    emitRoomSnapshot(io, payload.roomId, info.room.buildSnapshot(), "bid_landlord");
  });

  socket.on("pass_turn", (payload: PassTurnPayload, ack?: (response: ActionAck) => void) => {
    const info = requireRoomAndPlayer(socket, roomStore);
    if (!info) {
      ack?.({ ok: false, code: "ROOM_NOT_FOUND", message: "Room not found or session expired" });
      return;
    }
    if (payload.roomId !== socket.data.roomId) {
      ack?.({ ok: false, code: "ROOM_MISMATCH", message: "Room mismatch" });
      return;
    }

    const cached = info.room.getCachedClientActionAck(info.playerId, "pass_turn", payload.clientActionId);
    if (cached) {
      ack?.({
        ...cached,
        snapshot: cached.ok ? info.room.buildSnapshot(info.playerId) : undefined,
      });
      logRoomEvent(logger, "info", info.room, "pass turn deduplicated", {
        action: "pass_turn",
        playerId: info.playerId,
        clientActionId: payload.clientActionId,
      });
      return;
    }

    const result = info.room.handlePassTurn(info.playerId);
    info.room.rememberClientActionAck(info.playerId, "pass_turn", payload.clientActionId, {
      ok: result.ok,
      code: result.code,
      message: result.message,
      roomId: result.roomId,
      actionId: result.actionId,
    });
    if (!result.ok) {
      logRoomEvent(logger, "warn", info.room, "pass turn rejected", {
        action: "pass_turn",
        playerId: info.playerId,
        clientActionId: payload.clientActionId,
        code: result.code ?? "PASS_REJECTED",
        message: result.message ?? "Pass turn rejected",
      });
      ack?.(result);
      socket.emit("action_rejected", {
        roomId: payload.roomId,
        action: "pass_turn",
        code: result.code ?? "PASS_REJECTED",
        message: result.message ?? "Pass turn rejected",
        actionId: result.actionId,
        serverTime: Date.now()
      });
      return;
    }

    const viewerSnapshot = info.room.buildSnapshot(info.playerId);
    ack?.({
      ...result,
      snapshot: viewerSnapshot
    });

    logRoomEvent(logger, "info", info.room, "pass turn accepted", {
      action: "pass_turn",
      playerId: info.playerId,
      actionId: result.actionId,
      clientActionId: payload.clientActionId,
      reason: payload.reason ?? "voluntary",
    });

    emitRoomSnapshot(io, payload.roomId, info.room.buildSnapshot(), "pass_turn");
  });

  socket.on("request_hint", (payload: RequestHintPayload, ack?: (response: HintAck) => void) => {
    const info = requireRoomAndPlayer(socket, roomStore);
    if (!info) {
      ack?.({ ok: false, code: "ROOM_NOT_FOUND", message: "Room not found or session expired" });
      return;
    }
    if (payload.roomId !== socket.data.roomId) {
      ack?.({ ok: false, code: "ROOM_MISMATCH", message: "Room mismatch" });
      return;
    }

    const result = info.room.buildHint(info.playerId, payload.maxCandidates);
    ack?.(result);
    logRoomEvent(logger, result.ok ? "info" : "warn", info.room, result.ok ? "request hint accepted" : "request hint rejected", {
      action: "request_hint",
      playerId: info.playerId,
      maxCandidates: payload.maxCandidates ?? 3,
      candidateCount: result.candidates?.length ?? 0,
      code: result.code,
      message: result.message,
    });
    if (result.ok) {
      socket.emit("hint_response", {
        roomId: payload.roomId,
        candidates: result.candidates ?? [],
        serverTime: Date.now()
      });
    }
  });

  socket.on("request_replay", (payload: RequestReplayPayload, ack?: (response: ReplayAck) => void) => {
    const info = requireRoomAndPlayer(socket, roomStore);
    if (!info) {
      ack?.({ ok: false, code: "ROOM_NOT_FOUND", message: "Room not found or session expired" });
      return;
    }
    if (payload.roomId !== socket.data.roomId) {
      ack?.({ ok: false, code: "ROOM_MISMATCH", message: "Room mismatch" });
      return;
    }

    const cached = info.room.getCachedClientActionAck(info.playerId, "request_replay", payload.clientActionId);
    if (cached) {
      ack?.({
        ok: cached.ok,
        code: cached.code,
        message: cached.message,
        roomId: cached.roomId,
        snapshot: cached.ok ? info.room.buildSnapshot(info.playerId) : undefined,
      });
      logRoomEvent(logger, "info", info.room, "request replay deduplicated", {
        action: "request_replay",
        playerId: info.playerId,
        clientActionId: payload.clientActionId,
      });
      return;
    }

    const result = info.room.handleRequestReplay(info.playerId);
    info.room.rememberClientActionAck(info.playerId, "request_replay", payload.clientActionId, {
      ok: result.ok,
      code: result.code,
      message: result.message,
      roomId: result.roomId,
    });
    if (!result.ok) {
      logRoomEvent(logger, "warn", info.room, "request replay rejected", {
        action: "request_replay",
        playerId: info.playerId,
        clientActionId: payload.clientActionId,
        code: result.code ?? "REPLAY_REJECTED",
        message: result.message ?? "Replay rejected",
      });
      ack?.(result);
      return;
    }

    const viewerSnapshot = info.room.buildSnapshot(info.playerId);
    ack?.({
      ...result,
      snapshot: viewerSnapshot
    });

    logRoomEvent(logger, "info", info.room, "request replay accepted", {
      action: "request_replay",
      playerId: info.playerId,
      clientActionId: payload.clientActionId,
    });

    emitRoomSnapshot(io, payload.roomId, info.room.buildSnapshot(), "request_replay");
  });

  socket.on("reconnect_restore", (payload: ReconnectRestorePayload, ack?: (response: ReconnectRestoreAck) => void) => {
    handleReconnectRestore(io, socket, roomStore, guestSessions, payload, ack, logger);
  });

  socket.on("quick_voice", (payload: QuickVoicePayload, ack?: (response: QuickVoiceAck) => void) => {
    const info = requireRoomAndPlayer(socket, roomStore);
    if (!info) {
      ack?.({ ok: false, code: "ROOM_NOT_FOUND", message: "Room not found or session expired" });
      return;
    }
    if (payload.roomId !== socket.data.roomId) {
      ack?.({ ok: false, code: "ROOM_MISMATCH", message: "Room mismatch" });
      return;
    }

    const text = payload.text?.trim().slice(0, 60) ?? "";
    if (!text) {
      ack?.({ ok: false, code: "VOICE_EMPTY", message: "Voice text is empty" });
      return;
    }

    const cached = info.room.getCachedClientActionAck(info.playerId, "quick_voice", payload.clientActionId);
    if (cached) {
      ack?.({
        ok: cached.ok,
        code: cached.code,
        message: cached.message,
        roomId: cached.roomId,
      });
      logRoomEvent(logger, "info", info.room, "quick voice deduplicated", {
        action: "quick_voice",
        playerId: info.playerId,
        clientActionId: payload.clientActionId,
      });
      return;
    }

    const voiceKey = payload.voiceKey?.trim().slice(0, 32) ?? "custom";
    const now = Date.now();
    const rateLimit = consumeQuickVoiceRateLimit(payload.roomId, info.playerId, now);
    if (!rateLimit.ok) {
      const retryAfterMs = rateLimit.retryAfterMs ?? QUICK_VOICE_WINDOW_MS;
      const result = {
        ok: false,
        code: "VOICE_RATE_LIMITED",
        message: "Quick voice rate limit exceeded",
        roomId: payload.roomId,
        retryAfterMs,
      } satisfies QuickVoiceAck;
      info.room.rememberClientActionAck(info.playerId, "quick_voice", payload.clientActionId, result);
      ack?.(result);
      socket.emit("action_rejected", {
        roomId: payload.roomId,
        action: "quick_voice",
        code: "VOICE_RATE_LIMITED",
        message: "Quick voice rate limit exceeded",
        serverTime: now,
      });
      logRoomEvent(logger, "warn", info.room, "quick voice rejected by rate limit", {
        action: "quick_voice",
        playerId: info.playerId,
        socketId: socket.id,
        remoteAddress,
        retryAfterMs,
        clientActionId: payload.clientActionId,
      });
      return;
    }

    io.to(payload.roomId).emit("quick_voice", {
      roomId: payload.roomId,
      playerId: info.playerId,
      voiceKey,
      text,
      playedAt: now,
      serverTime: now
    });

    const result = { ok: true, roomId: payload.roomId } satisfies QuickVoiceAck;
    info.room.rememberClientActionAck(info.playerId, "quick_voice", payload.clientActionId, result);
    ack?.(result);
    logRoomEvent(logger, "info", info.room, "quick voice accepted", {
      action: "quick_voice",
      playerId: info.playerId,
      voiceKey,
      clientActionId: payload.clientActionId,
      textLength: text.length,
      remoteAddress,
    });
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId) {
      return;
    }
    const room = roomStore.get(roomId);
    room?.onDisconnect(socket.id);
    if (room) {
      logRoomEvent(logger, "info", room, "socket disconnected", {
        action: "disconnect",
        socketId: socket.id,
        playerId: socket.data.playerId,
      });
      emitRoomSnapshot(io, roomId, room.buildSnapshot(), "player_left");
    }
    clearQuickVoiceRate(socket.data.roomId, socket.data.playerId);
  });
}

function handleReconnectRestore(
  io: TypedServer,
  socket: TypedSocket,
  roomStore: MemoryRoomStore,
  guestSessions: GuestSessionStore,
  payload: ReconnectRestorePayload,
  ack?: (response: ReconnectRestoreAck) => void,
  logger?: FastifyBaseLogger
): void {
  const guestSession = guestSessions.touchSession(payload.sessionToken);
  if (!guestSession) {
    ack?.({
      ok: false,
      code: payload.sessionToken ? "SESSION_INVALID" : "AUTH_REQUIRED",
      message: payload.sessionToken ? "Session token is invalid." : "Session token is required."
    });
    return;
  }
  const room = roomStore.get(payload.roomId);
  if (!room) {
    ack?.({ ok: false, code: "ROOM_NOT_FOUND", message: "Room not found" });
    return;
  }
  room.setBroadcaster((snapshot, reason) => emitRoomSnapshot(io, room.roomId, snapshot, reason));

  const result = room.reconnect(payload.playerId, payload.reconnectToken, socket.id);
  if (!result.ok || !result.snapshot || !result.roomId || !result.playerId) {
    if (logger) {
      logRoomEvent(logger, "warn", room, "reconnect restore rejected", {
        action: "reconnect_restore",
        playerId: payload.playerId,
        guestNickname: guestSession.nickname,
        code: result.code ?? "RECONNECT_FAILED",
        message: result.message ?? "Reconnect restore failed",
      });
    }
    ack?.({
      ok: false,
      code: result.code ?? "RECONNECT_FAILED",
      message: result.message ?? "Reconnect restore failed"
    });
    return;
  }

  socket.join(result.roomId);
  socket.data.roomId = result.roomId;
  socket.data.playerId = result.playerId;

  const latestSnapshot = room.buildSnapshot(result.playerId);
  ack?.({
    ok: true,
    roomId: result.roomId,
    snapshot: latestSnapshot
  });

  if (logger) {
    logRoomEvent(logger, "info", room, "reconnect restore accepted", {
      action: "reconnect_restore",
      playerId: result.playerId,
      socketId: socket.id,
      guestNickname: guestSession.nickname,
    });
  }

  socket.emit("reconnect_restore", {
    roomId: result.roomId,
    snapshot: latestSnapshot,
    serverTime: Date.now()
  });

  emitRoomSnapshot(io, result.roomId, room.buildSnapshot(), "reconnect_restore");
}

function emitRoomSnapshot(
  io: TypedServer,
  roomId: string,
  snapshot: RoomSnapshot,
  reason:
    | "player_joined"
    | "player_left"
    | "ready_changed"
    | "bid_landlord"
    | "play_cards"
    | "pass_turn"
    | "request_replay"
    | "server_push"
    | "reconnect_restore"
): void {
  io.to(roomId).emit("room_snapshot", {
    roomId,
    snapshot,
    reason,
    serverTime: Date.now()
  });
}

function logRoomEvent(
  logger: FastifyBaseLogger,
  level: "info" | "warn",
  room: NonNullable<ReturnType<MemoryRoomStore["get"]>>,
  message: string,
  details: Record<string, unknown>
): void {
  logger[level](
    {
      ...room.getDebugState(),
      ...details,
    },
    message
  );
}

function consumeQuickVoiceRateLimit(
  roomId: string,
  playerId: string,
  now: number
): { ok: true } | { ok: false; retryAfterMs: number } {
  const key = `${roomId}:${playerId}`;
  const current = quickVoiceRateMap.get(key);
  if (!current) {
    quickVoiceRateMap.set(key, {
      windowStartedAt: now,
      count: 1,
      mutedUntil: 0,
    });
    return { ok: true };
  }

  if (current.mutedUntil > now) {
    return { ok: false, retryAfterMs: Math.max(250, current.mutedUntil - now) };
  }

  if (now - current.windowStartedAt >= QUICK_VOICE_WINDOW_MS) {
    current.windowStartedAt = now;
    current.count = 1;
    return { ok: true };
  }

  current.count += 1;
  if (current.count > QUICK_VOICE_MAX_PER_WINDOW) {
    current.mutedUntil = now + QUICK_VOICE_MUTE_MS;
    current.windowStartedAt = now;
    current.count = 0;
    return { ok: false, retryAfterMs: QUICK_VOICE_MUTE_MS };
  }
  return { ok: true };
}

function clearQuickVoiceRate(roomId?: string, playerId?: string): void {
  if (!roomId || !playerId) {
    return;
  }
  quickVoiceRateMap.delete(`${roomId}:${playerId}`);
}
