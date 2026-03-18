import { io, type Socket } from "socket.io-client";
import type {
  ActionAck,
  ActionRejectedEvent,
  BidLandlordPayload,
  HintAck,
  HintResponseEvent,
  JoinRoomAck,
  NetworkCard,
  QuickVoiceAck,
  QuickVoiceEvent,
  ReplayAck,
  ReconnectRestoreAck,
  ReconnectRestoreEvent,
  RoomSnapshotEvent,
} from "./contracts";

type JoinOptions = {
  roomId?: string;
  nickname?: string;
  sessionToken?: string;
  autoFillBots?: boolean;
};

type RoomClientEvents = {
  room_snapshot: RoomSnapshotEvent;
  hint_response: HintResponseEvent;
  quick_voice: QuickVoiceEvent;
  reconnect_restore: ReconnectRestoreEvent;
  action_rejected: ActionRejectedEvent;
  connected: void;
  disconnected: string;
  connect_error: string;
};

type Unsubscribe = () => void;

type ListenerMap = {
  [K in keyof RoomClientEvents]: Set<(payload: RoomClientEvents[K]) => void>;
};

const SESSION_STORAGE_KEY = "wechat-game.room.session";
const AUTH_STORAGE_KEY = "wechat-game.auth.session";

type PersistedSession = {
  roomId?: string;
  playerId?: string;
  reconnectToken?: string;
};

type PersistedAuthSession = {
  sessionToken?: string;
};

export class RoomClient {
  private socket: Socket | null = null;
  private roomId: string | null = null;
  private playerId: string | null = null;
  private reconnectToken: string | null = null;
  private sessionToken: string | null = null;
  private quickVoiceCooldownUntil = 0;
  private readonly listeners: ListenerMap = {
    room_snapshot: new Set(),
    hint_response: new Set(),
    quick_voice: new Set(),
    reconnect_restore: new Set(),
    action_rejected: new Set(),
    connected: new Set(),
    disconnected: new Set(),
    connect_error: new Set(),
  };

  on<K extends keyof RoomClientEvents>(
    event: K,
    listener: (payload: RoomClientEvents[K]) => void
  ): Unsubscribe {
    this.listeners[event].add(listener);
    return () => {
      this.listeners[event].delete(listener);
    };
  }

  async connectAndJoin(options: JoinOptions): Promise<JoinRoomAck> {
    this.ensureSocket();
    if (!this.socket) {
      throw new Error("Socket initialization failed.");
    }

    if (!this.socket.connected) {
      await this.waitForConnect();
    }

    const saved = this.loadSession();
    const auth = this.loadAuthSession();
    const targetRoomId = options.roomId ?? saved.roomId ?? undefined;
    const useSavedSession = !targetRoomId || !saved.roomId || saved.roomId === targetRoomId;
    const payload = {
      roomId: targetRoomId,
      playerId: useSavedSession ? saved.playerId : undefined,
      reconnectToken: useSavedSession ? saved.reconnectToken : undefined,
      nickname: options.nickname ?? "你",
      sessionToken: options.sessionToken ?? auth.sessionToken,
      autoFillBots: options.autoFillBots,
    };

    const joinAck = await this.emitWithAck<JoinRoomAck>("join_room", payload);
    if (joinAck.ok) {
      this.roomId = joinAck.roomId ?? payload.roomId ?? null;
      this.playerId = joinAck.playerId ?? payload.playerId ?? null;
      this.reconnectToken = joinAck.reconnectToken ?? payload.reconnectToken ?? null;
      this.sessionToken = payload.sessionToken ?? null;
      this.saveSession();
      this.saveAuthSession();
    }

    return joinAck;
  }

  async playCards(cards: NetworkCard[]): Promise<ActionAck> {
    if (!this.roomId) {
      return { ok: false, code: "ROOM_NOT_JOINED", message: "Room is not joined." };
    }
    return this.emitWithAck<ActionAck>("play_cards", {
      roomId: this.roomId,
      cards,
      clientActionId: makeClientActionId(),
    });
  }

  async bidLandlord(bid: number): Promise<ActionAck> {
    if (!this.roomId) {
      return { ok: false, code: "ROOM_NOT_JOINED", message: "Room is not joined." };
    }
    return this.emitWithAck<ActionAck>("bid_landlord", {
      roomId: this.roomId,
      bid,
      clientActionId: makeClientActionId(),
    } satisfies BidLandlordPayload);
  }

  async passTurn(): Promise<ActionAck> {
    if (!this.roomId) {
      return { ok: false, code: "ROOM_NOT_JOINED", message: "Room is not joined." };
    }
    return this.emitWithAck<ActionAck>("pass_turn", {
      roomId: this.roomId,
      reason: "voluntary",
      clientActionId: makeClientActionId(),
    });
  }

  async requestHint(maxCandidates = 3): Promise<HintAck> {
    if (!this.roomId) {
      return { ok: false, code: "ROOM_NOT_JOINED", message: "Room is not joined." };
    }
    return this.emitWithAck<HintAck>("request_hint", {
      roomId: this.roomId,
      maxCandidates,
    });
  }

  async reconnectRestore(): Promise<ReconnectRestoreAck> {
    if (!this.roomId || !this.playerId || !this.reconnectToken) {
      return { ok: false, code: "SESSION_MISSING", message: "Reconnect session missing." };
    }
    return this.emitWithAck<ReconnectRestoreAck>("reconnect_restore", {
      roomId: this.roomId,
      playerId: this.playerId,
      reconnectToken: this.reconnectToken,
      sessionToken: this.sessionToken,
    });
  }

  async requestReplay(): Promise<ReplayAck> {
    if (!this.roomId) {
      return { ok: false, code: "ROOM_NOT_JOINED", message: "Room is not joined." };
    }
    return this.emitWithAck<ReplayAck>("request_replay", {
      roomId: this.roomId,
      clientActionId: makeClientActionId(),
    });
  }

  async sendQuickVoice(voiceKey: string, text: string): Promise<QuickVoiceAck> {
    if (!this.roomId || !this.playerId) {
      return { ok: false, code: "ROOM_NOT_JOINED", message: "Room is not joined." };
    }
    const now = Date.now();
    if (now < this.quickVoiceCooldownUntil) {
      const retryAfterMs = this.quickVoiceCooldownUntil - now;
      return {
        ok: false,
        code: "VOICE_RATE_LIMITED",
        message: "Quick voice is temporarily rate limited.",
        roomId: this.roomId,
        retryAfterMs,
      };
    }
    const ack = await this.emitWithAck<QuickVoiceAck>("quick_voice", {
      roomId: this.roomId,
      voiceKey,
      text,
      playedAt: now,
      playerId: this.playerId,
      clientActionId: makeClientActionId(),
    });
    if (!ack.ok && ack.code === "VOICE_RATE_LIMITED") {
      const retryAfterMs = Math.max(250, ack.retryAfterMs ?? 2000);
      this.quickVoiceCooldownUntil = Date.now() + retryAfterMs;
    } else if (ack.ok) {
      this.quickVoiceCooldownUntil = 0;
    }
    return ack;
  }

  getSession() {
    return {
      roomId: this.roomId,
      playerId: this.playerId,
      reconnectToken: this.reconnectToken,
      sessionToken: this.sessionToken,
    };
  }

  clearSession(): void {
    this.roomId = null;
    this.playerId = null;
    this.reconnectToken = null;
    if (typeof window === "undefined") {
      return;
    }
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  setAuthSessionToken(sessionToken: string | null): void {
    this.sessionToken = sessionToken;
    this.saveAuthSession();
  }

  clearAuthSession(): void {
    this.sessionToken = null;
    if (typeof window === "undefined") {
      return;
    }
    try {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  dispose(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }

  private ensureSocket(): void {
    if (this.socket) {
      return;
    }

    const url = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? "http://localhost:3000";
    this.socket = io(url, {
      autoConnect: false,
      reconnection: true,
      timeout: 4000,
    });

    this.socket.on("connect", () => {
      this.emit("connected", undefined);
    });

    this.socket.on("disconnect", (reason) => {
      this.emit("disconnected", reason);
    });

    this.socket.on("connect_error", (error) => {
      this.emit("connect_error", error.message);
    });

    this.socket.on("room_snapshot", (event: RoomSnapshotEvent) => {
      this.emit("room_snapshot", event);
    });

    this.socket.on("hint_response", (event: HintResponseEvent) => {
      this.emit("hint_response", event);
    });

    this.socket.on("quick_voice", (event: QuickVoiceEvent) => {
      this.emit("quick_voice", event);
    });

    this.socket.on("reconnect_restore", (event: ReconnectRestoreEvent) => {
      this.emit("reconnect_restore", event);
    });

    this.socket.on("action_rejected", (event: ActionRejectedEvent) => {
      this.emit("action_rejected", event);
    });
  }

  private waitForConnect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.socket) {
        reject(new Error("Socket not initialized."));
        return;
      }

      let finished = false;
      const timeoutId = window.setTimeout(() => {
        if (finished) {
          return;
        }
        finished = true;
        cleanup();
        reject(new Error("Connect timeout"));
      }, 4500);

      const onConnect = () => {
        if (finished) {
          return;
        }
        finished = true;
        cleanup();
        resolve();
      };

      const onError = (error: Error) => {
        if (finished) {
          return;
        }
        finished = true;
        cleanup();
        reject(error);
      };

      const cleanup = () => {
        window.clearTimeout(timeoutId);
        this.socket?.off("connect", onConnect);
        this.socket?.off("connect_error", onError);
      };

      this.socket.on("connect", onConnect);
      this.socket.on("connect_error", onError);
      this.socket.connect();
    });
  }

  private emitWithAck<TResponse>(event: string, payload: object): Promise<TResponse> {
    return new Promise((resolve, reject) => {
      if (!this.socket) {
        reject(new Error("Socket not initialized."));
        return;
      }

      const timeoutId = window.setTimeout(() => {
        reject(new Error(`Ack timeout: ${event}`));
      }, 4500);

      this.socket.emit(event, payload, (response: TResponse) => {
        window.clearTimeout(timeoutId);
        resolve(response);
      });
    });
  }

  private emit<K extends keyof RoomClientEvents>(event: K, payload: RoomClientEvents[K]): void {
    for (const listener of this.listeners[event]) {
      listener(payload);
    }
  }

  private loadSession(): PersistedSession {
    if (typeof window === "undefined") {
      return {};
    }

    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return {};
    }

    try {
      const parsed = JSON.parse(raw) as PersistedSession;
      return {
        roomId: parsed.roomId,
        playerId: parsed.playerId,
        reconnectToken: parsed.reconnectToken,
      };
    } catch {
      return {};
    }
  }

  private saveSession(): void {
    if (typeof window === "undefined") {
      return;
    }

    const payload: PersistedSession = {
      roomId: this.roomId ?? undefined,
      playerId: this.playerId ?? undefined,
      reconnectToken: this.reconnectToken ?? undefined,
    };
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  }

  private loadAuthSession(): PersistedAuthSession {
    if (typeof window === "undefined") {
      return {};
    }

    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) {
      return {};
    }

    try {
      const parsed = JSON.parse(raw) as PersistedAuthSession;
      this.sessionToken = parsed.sessionToken ?? null;
      return {
        sessionToken: parsed.sessionToken,
      };
    } catch {
      return {};
    }
  }

  private saveAuthSession(): void {
    if (typeof window === "undefined") {
      return;
    }

    const payload: PersistedAuthSession = {
      sessionToken: this.sessionToken ?? undefined,
    };
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore
    }
  }
}

export function createRoomClient(): RoomClient {
  return new RoomClient();
}

function makeClientActionId(): string {
  const generator = globalThis.crypto?.randomUUID;
  if (typeof generator === "function") {
    return generator.call(globalThis.crypto);
  }
  return `ca-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
