import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FastifyInstance } from "fastify";

interface GuestLoginBody {
  nickname?: string;
}

interface GuestSessionRecord {
  sessionToken: string;
  nickname: string;
  issuedAt: number;
  lastSeenAt: number;
}

interface GuestSessionStoreOptions {
  persistenceFilePath?: string;
  flushDebounceMs?: number;
}

interface GuestSessionPersistencePayload {
  version: 1;
  updatedAt: number;
  sessions: GuestSessionRecord[];
}

export interface GuestSessionStoreDebugState {
  sessionCount: number;
  persistenceFilePath: string | null;
  dirty: boolean;
  lastLoadedAt: number | null;
  lastFlushedAt: number | null;
}

function buildGuestNickname(): string {
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `Guest${suffix}`;
}

export class GuestSessionStore {
  private readonly sessions = new Map<string, GuestSessionRecord>();
  private readonly persistenceFilePath: string | null;
  private readonly flushDebounceMs: number;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private lastLoadedAt: number | null = null;
  private lastFlushedAt: number | null = null;

  constructor(options?: GuestSessionStoreOptions) {
    this.persistenceFilePath = options?.persistenceFilePath?.trim() || null;
    this.flushDebounceMs = Math.max(200, options?.flushDebounceMs ?? 1200);
    this.loadPersistedSessions();
  }

  issueSession(nickname: string): GuestSessionRecord {
    const now = Date.now();
    const record: GuestSessionRecord = {
      sessionToken: randomUUID(),
      nickname,
      issuedAt: now,
      lastSeenAt: now,
    };
    this.sessions.set(record.sessionToken, record);
    this.schedulePersist();
    return record;
  }

  validateSession(sessionToken?: string): GuestSessionRecord | null {
    if (!sessionToken) {
      return null;
    }
    return this.sessions.get(sessionToken) ?? null;
  }

  touchSession(sessionToken?: string): GuestSessionRecord | null {
    const record = this.validateSession(sessionToken);
    if (!record) {
      return null;
    }
    record.lastSeenAt = Date.now();
    this.schedulePersist();
    return record;
  }

  pruneExpiredSessions(ttlMs: number, now = Date.now()): string[] {
    const pruned: string[] = [];
    for (const [token, record] of this.sessions.entries()) {
      if (now - record.lastSeenAt < ttlMs) {
        continue;
      }
      this.sessions.delete(token);
      pruned.push(token);
    }
    if (pruned.length > 0) {
      this.schedulePersist();
    }
    return pruned;
  }

  getDebugState(): GuestSessionStoreDebugState {
    return {
      sessionCount: this.sessions.size,
      persistenceFilePath: this.persistenceFilePath,
      dirty: this.dirty,
      lastLoadedAt: this.lastLoadedAt,
      lastFlushedAt: this.lastFlushedAt,
    };
  }

  dispose(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.flushPersistedSessions();
  }

  private loadPersistedSessions(): void {
    if (!this.persistenceFilePath || !existsSync(this.persistenceFilePath)) {
      return;
    }

    try {
      const raw = readFileSync(this.persistenceFilePath, "utf8");
      const payload = JSON.parse(raw) as GuestSessionPersistencePayload;
      if (payload.version !== 1 || !Array.isArray(payload.sessions)) {
        return;
      }
      for (const item of payload.sessions) {
        if (!item || typeof item.sessionToken !== "string" || typeof item.nickname !== "string") {
          continue;
        }
        this.sessions.set(item.sessionToken, {
          sessionToken: item.sessionToken,
          nickname: item.nickname,
          issuedAt: Number(item.issuedAt) || Date.now(),
          lastSeenAt: Number(item.lastSeenAt) || Date.now(),
        });
      }
      this.lastLoadedAt = Date.now();
    } catch {
      // ignore broken persistence payload
    }
  }

  private schedulePersist(): void {
    if (!this.persistenceFilePath) {
      return;
    }
    this.dirty = true;
    if (this.persistTimer) {
      return;
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushPersistedSessions();
    }, this.flushDebounceMs);
    this.persistTimer.unref?.();
  }

  private flushPersistedSessions(): void {
    if (!this.persistenceFilePath || !this.dirty) {
      return;
    }
    try {
      mkdirSync(dirname(this.persistenceFilePath), { recursive: true });
      const payload: GuestSessionPersistencePayload = {
        version: 1,
        updatedAt: Date.now(),
        sessions: [...this.sessions.values()],
      };
      const tempFile = `${this.persistenceFilePath}.tmp`;
      writeFileSync(tempFile, JSON.stringify(payload), "utf8");
      renameSync(tempFile, this.persistenceFilePath);
      this.dirty = false;
      this.lastFlushedAt = Date.now();
    } catch {
      // ignore persistence failures; in-memory session still works
    }
  }
}

export async function registerGuestRoutes(app: FastifyInstance, guestSessions: GuestSessionStore): Promise<void> {
  app.post<{ Body: GuestLoginBody }>("/api/guest", async (request) => {
    const nickname = request.body?.nickname?.trim() || buildGuestNickname();
    const session = guestSessions.issueSession(nickname);

    return {
      ok: true,
      sessionToken: session.sessionToken,
      nickname: session.nickname,
      issuedAt: session.issuedAt,
    };
  });
}
