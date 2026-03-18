import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  canBeatLeadCombo,
  createInitialState,
  detectCombo,
  getRankValue,
  reduceEngineState,
  scoreCards,
  sortCardsByRank,
  THREE_PLAYER_LANDLORD_510K,
  type Card as CoreCard,
  type CardRank,
  type Combo,
  type EngineState,
  type GameRuleSet
} from "@wechat-game/game-core";
import type {
  ActionAck,
  BidLandlordPayload,
  GameCard,
  HintAck,
  HintCandidate,
  JoinRoomPayload,
  MatchPublicView,
  PlayerPublicView,
  ReplayAck,
  RoomPhase,
  RoomSnapshot
} from "@wechat-game/protocol";

const MAX_PLAYERS = 3;
const DEFAULT_RULE_PRESET = "three-player-landlord-510k";
const BOT_ACT_STEP_LIMIT = 48;
const TURN_DURATION_MS = 15000;
const MATCH_MAX_ROUNDS = 3;
const MATCH_TARGET_WINS = 2;
const MAX_RECENT_PLAYS = 24;

interface InternalPlayerState {
  playerId: string;
  nickname: string;
  seat: 0 | 1 | 2;
  isReady: boolean;
  isOnline: boolean;
  isTrustee: boolean;
  reconnectToken: string;
  socketId?: string;
  isBot: boolean;
  avatarKey?: string;
}

interface JoinResult {
  ok: boolean;
  code?: string;
  message?: string;
  roomId?: string;
  playerId?: string;
  reconnectToken?: string;
  snapshot?: RoomSnapshot;
}

interface BotCandidate {
  cards: CoreCard[];
  combo: Combo;
}

interface MatchStanding {
  totalScore: number;
  roundWins: number;
  landlordWins: number;
}

interface BidRecord {
  playerId: string;
  bid: number;
  actedAt: number;
}

interface BiddingState {
  order: string[];
  currentIndex: number;
  highestBid: number;
  highestBidPlayerId: string | null;
  history: BidRecord[];
}

type IdempotentActionName =
  | "play_cards"
  | "pass_turn"
  | "bid_landlord"
  | "request_replay"
  | "quick_voice";

type CachedClientActionAck = {
  ok: boolean;
  code?: string;
  message?: string;
  roomId?: string;
  actionId?: string;
};

export interface RoomDebugState {
  roomId: string;
  phase: RoomPhase;
  currentTurnPlayerId: string | null;
  actionDeadlineAt: number | null;
  bidding:
    | {
        currentBidPlayerId: string | null;
        highestBid: number;
        highestBidPlayerId: string | null;
        historySize: number;
      }
    | null;
  currentRound: number;
  updatedAt: number;
  onlineHumanCount: number;
  totalPlayerCount: number;
  vacantSince: number | null;
}

export type RoomLogEntry = RoomDebugState & {
  level: "info" | "warn";
  message: string;
  action?: string;
  playerId?: string;
  details?: Record<string, unknown>;
};

type PersistedRoomState = {
  version: 1;
  roomId: string;
  createdAt: number;
  updatedAt: number;
  dealCounter: number;
  currentRound: number;
  lastSettledRound: number;
  autoBotGuard: number;
  actionDeadlineAt: number | null;
  biddingState: BiddingState | null;
  matchStandings: Array<[string, MatchStanding]>;
  lastHumanVacantAt: number | null;
  players: InternalPlayerState[];
  engineState: EngineState;
  bottomCards: GameCard[];
};

interface MemoryRoomStoreOptions {
  persistenceFilePath?: string;
  flushDebounceMs?: number;
}

interface PersistedRoomStorePayload {
  version: 1;
  updatedAt: number;
  rooms: PersistedRoomState[];
}

export interface RoomStoreDebugState {
  roomCount: number;
  roomIds: string[];
  persistenceFilePath: string | null;
  dirty: boolean;
  lastLoadedAt: number | null;
  lastFlushedAt: number | null;
}

export class MemoryRoom {
  public readonly roomId: string;
  public readonly createdAt: number;

  private readonly players = new Map<string, InternalPlayerState>();
  private readonly botPlayerIds = new Set<string>();
  private readonly playerIdBySocketId = new Map<string, string>();

  private engineState: EngineState = createInitialState(THREE_PLAYER_LANDLORD_510K);
  private bottomCards: GameCard[] = [];
  private updatedAt = Date.now();
  private dealCounter = 0;
  private currentRound = 0;
  private lastSettledRound = 0;
  private autoBotTimer: ReturnType<typeof setTimeout> | null = null;
  private actionDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private autoBotGuard = 0;
  private actionDeadlineAt: number | null = null;
  private biddingState: BiddingState | null = null;
  private readonly matchStandings = new Map<string, MatchStanding>();
  private readonly clientActionCache = new Map<string, Map<string, CachedClientActionAck>>();
  private lastHumanVacantAt: number | null;
  private readonly logEvent: ((entry: RoomLogEntry) => void) | null;
  private readonly onStateChanged: ((roomId: string) => void) | null;
  private broadcaster:
    | ((snapshot: RoomSnapshot, reason: "bid_landlord" | "play_cards" | "pass_turn" | "server_push" | "request_replay") => void)
    | null = null;

  constructor(
    roomId: string,
    logEvent?: (entry: RoomLogEntry) => void,
    onStateChanged?: (roomId: string) => void
  ) {
    this.roomId = roomId;
    this.createdAt = Date.now();
    this.lastHumanVacantAt = this.createdAt;
    this.logEvent = logEvent ?? null;
    this.onStateChanged = onStateChanged ?? null;
  }

  setBroadcaster(
    broadcaster: (
      snapshot: RoomSnapshot,
      reason: "bid_landlord" | "play_cards" | "pass_turn" | "server_push" | "request_replay"
    ) => void
  ): void {
    this.broadcaster = broadcaster;
  }

  join(payload: JoinRoomPayload, socketId: string): JoinResult {
    const playerId = payload.playerId ?? randomUUID();
    const nickname = payload.nickname?.trim() || `Guest${Math.floor(1000 + Math.random() * 9000)}`;
    const existing = this.players.get(playerId);

    if (existing) {
      if (payload.reconnectToken && payload.reconnectToken !== existing.reconnectToken) {
        return {
          ok: false,
          code: "RECONNECT_TOKEN_INVALID",
          message: "Invalid reconnect token"
        };
      }

      this.bindPlayerSocket(existing, socketId);
      this.touch();

      return {
        ok: true,
        roomId: this.roomId,
        playerId,
        reconnectToken: existing.reconnectToken,
        snapshot: this.buildSnapshot(playerId)
      };
    }

    if (this.players.size >= MAX_PLAYERS) {
      const claimedBot = !payload.playerId ? this.findClaimableBot(payload.preferredSeat) : null;
      if (claimedBot) {
        return this.claimBotSeat(claimedBot, nickname, socketId);
      }
      return {
        ok: false,
        code: "ROOM_FULL",
        message: "Room is full"
      };
    }

    const roomWasEmpty = this.players.size === 0;
    const seat = this.nextSeat();
    const reconnectToken = randomUUID();
    this.players.set(playerId, {
      playerId,
      nickname,
      seat,
      isReady: true,
      isOnline: true,
      isTrustee: false,
      reconnectToken,
      socketId,
      isBot: false,
      avatarKey: "hero"
    });
    this.bindPlayerSocket(this.players.get(playerId)!, socketId);

    if (roomWasEmpty && payload.autoFillBots !== false) {
      this.addDemoOpponents();
    }

    if (this.players.size === MAX_PLAYERS && this.engineState.phase === "not_started") {
      this.startRound();
      this.scheduleAutoTurns();
    }

    this.touch();

    return {
      ok: true,
      roomId: this.roomId,
      playerId,
      reconnectToken,
      snapshot: this.buildSnapshot(playerId)
    };
  }

  reconnect(playerId: string, reconnectToken: string, socketId: string): JoinResult {
    const player = this.players.get(playerId);
    if (!player) {
      return {
        ok: false,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found"
      };
    }
    if (player.reconnectToken !== reconnectToken) {
      return {
        ok: false,
        code: "RECONNECT_TOKEN_INVALID",
        message: "Invalid reconnect token"
      };
    }
    if (player.isBot) {
      return {
        ok: false,
        code: "BOT_PLAYER",
        message: "Bot player cannot reconnect"
      };
    }

    this.bindPlayerSocket(player, socketId);
    this.touch();

    return {
      ok: true,
      roomId: this.roomId,
      playerId,
      reconnectToken: player.reconnectToken,
      snapshot: this.buildSnapshot(playerId)
    };
  }

  onDisconnect(socketId: string): void {
    const playerId = this.playerIdBySocketId.get(socketId);
    if (!playerId) {
      return;
    }

    this.playerIdBySocketId.delete(socketId);
    const player = this.players.get(playerId);
    if (!player || player.isBot) {
      return;
    }
    if (player.socketId !== socketId) {
      return;
    }

    player.isOnline = false;
    player.socketId = undefined;
    this.refreshVacancyMarker();
    this.touch();
  }

  getDebugState(): RoomDebugState {
    return {
      roomId: this.roomId,
      phase: toRoomPhase(this.engineState, this.players.size, this.isMatchFinished()),
      currentTurnPlayerId: this.engineState.currentTurnPlayerId,
      actionDeadlineAt: this.actionDeadlineAt,
      bidding: this.biddingState
        ? {
            currentBidPlayerId: this.biddingState.order[this.biddingState.currentIndex] ?? null,
            highestBid: this.biddingState.highestBid,
            highestBidPlayerId: this.biddingState.highestBidPlayerId,
            historySize: this.biddingState.history.length,
          }
        : null,
      currentRound: this.currentRound,
      updatedAt: this.updatedAt,
      onlineHumanCount: this.getOnlineHumanCount(),
      totalPlayerCount: this.players.size,
      vacantSince: this.lastHumanVacantAt,
    };
  }

  isPruneEligible(now: number, inactiveTtlMs: number): boolean {
    return this.lastHumanVacantAt !== null && now - this.lastHumanVacantAt >= inactiveTtlMs;
  }

  dispose(): void {
    this.clearAutoBotTimer();
    this.clearActionDeadlineTimer();
  }

  handlePlayCards(playerId: string, cards: GameCard[]): ActionAck {
    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, code: "PLAYER_NOT_FOUND", message: "Player not found" };
    }
    if (player.isBot) {
      return { ok: false, code: "BOT_ACTION_FORBIDDEN", message: "Bot action is forbidden from client" };
    }

    const cardIds = cards.map((card) => card.id);
    const nextState = reduceEngineState(this.engineState, {
      type: "play_cards",
      playerId,
      cardIds
    });

    if (nextState.lastError) {
      return {
        ok: false,
        code: "PLAY_REJECTED",
        message: nextState.lastError
      };
    }

    this.engineState = nextState;
    this.syncAfterTurnProgress();
    this.scheduleAutoTurns();

    return {
      ok: true,
      roomId: this.roomId,
      actionId: randomUUID(),
      snapshot: this.buildSnapshot(playerId)
    };
  }

  handlePassTurn(playerId: string): ActionAck {
    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, code: "PLAYER_NOT_FOUND", message: "Player not found" };
    }
    if (player.isBot) {
      return { ok: false, code: "BOT_ACTION_FORBIDDEN", message: "Bot action is forbidden from client" };
    }

    const nextState = reduceEngineState(this.engineState, {
      type: "pass_turn",
      playerId
    });

    if (nextState.lastError) {
      return {
        ok: false,
        code: "PASS_REJECTED",
        message: nextState.lastError
      };
    }

    this.engineState = nextState;
    this.syncAfterTurnProgress();
    this.scheduleAutoTurns();

    return {
      ok: true,
      roomId: this.roomId,
      actionId: randomUUID(),
      snapshot: this.buildSnapshot(playerId)
    };
  }

  buildHint(playerId: string, maxCandidates = 3): HintAck {
    const player = this.engineState.players[playerId];
    if (!player) {
      return { ok: false, code: "PLAYER_NOT_FOUND", message: "Player not found" };
    }

    const rawCandidates = enumerateHintCards(player.hand);
    const candidates: HintCandidate[] = [];
    const seen = new Set<string>();

    for (const raw of rawCandidates) {
      const combo = detectCombo(raw, this.engineState.ruleSet);
      if (!combo) {
        continue;
      }
      if (!canBeatLeadCombo(combo, this.engineState.trick.leadCombo, this.engineState.ruleSet)) {
        continue;
      }

      const key = combo.cards.map((card) => card.id).sort().join("|");
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      candidates.push({
        cards: combo.cards.map(toProtocolCard),
        comboType: combo.type,
        score: scoreCards(combo.cards, this.engineState.ruleSet),
        reason: describeHint(combo.type)
      });

      if (candidates.length >= maxCandidates) {
        break;
      }
    }

    return {
      ok: true,
      roomId: this.roomId,
      candidates
    };
  }

  handleBidLandlord(playerId: string, bid: number): ActionAck {
    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, code: "PLAYER_NOT_FOUND", message: "Player not found" };
    }
    if (player.isBot) {
      return { ok: false, code: "BOT_ACTION_FORBIDDEN", message: "Bot action is forbidden from client" };
    }
    return this.applyBidLandlord(playerId, bid);
  }

  private applyBidLandlord(playerId: string, bid: number): ActionAck {
    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, code: "PLAYER_NOT_FOUND", message: "Player not found" };
    }
    if (this.engineState.phase !== "awaiting_first_player" || !this.biddingState) {
      return { ok: false, code: "BIDDING_NOT_ACTIVE", message: "Bidding is not active." };
    }

    const currentBidPlayerId = this.biddingState.order[this.biddingState.currentIndex];
    if (currentBidPlayerId !== playerId) {
      return { ok: false, code: "BID_TURN_INVALID", message: "Not this player's bid turn." };
    }

    if (![0, 1, 2, 3].includes(bid)) {
      return { ok: false, code: "BID_INVALID", message: "Bid must be 0, 1, 2, or 3." };
    }
    if (bid > 0 && bid <= this.biddingState.highestBid) {
      return { ok: false, code: "BID_TOO_LOW", message: "Bid must exceed current highest bid." };
    }

    this.biddingState.history.push({
      playerId,
      bid,
      actedAt: Date.now(),
    });
    if (bid > this.biddingState.highestBid) {
      this.biddingState.highestBid = bid;
      this.biddingState.highestBidPlayerId = playerId;
    }

    const isResolvedEarly = bid === 3;
    const isLastBidder = this.biddingState.currentIndex >= this.biddingState.order.length - 1;

    if (isResolvedEarly || isLastBidder) {
      this.finishBidding();
    } else {
      this.biddingState.currentIndex += 1;
      this.updateActionDeadline();
    }

    this.scheduleAutoTurns();
    this.touch();

    return {
      ok: true,
      roomId: this.roomId,
      actionId: randomUUID(),
      snapshot: this.buildSnapshot(playerId),
    };
  }

  buildSnapshot(viewerPlayerId?: string): RoomSnapshot {
    const orderedPlayers = this.getOrderedPlayers();
    const lastPlayed = [...this.engineState.trick.plays].reverse().find((play) => play.kind === "play");

    const players: PlayerPublicView[] = orderedPlayers.map((player) => {
      const enginePlayer = this.engineState.players[player.playerId];
      return {
        playerId: player.playerId,
        nickname: player.nickname,
        seat: player.seat,
        score: enginePlayer?.score ?? 0,
        handCount: enginePlayer?.hand.length ?? 0,
        isReady: player.isReady,
        isOnline: player.isOnline,
        isTrustee: player.isTrustee,
        avatarKey: player.avatarKey
      };
    });

    const tableTrickIndex = this.engineState.trickHistory.length + 1;
    const lastCollected = this.engineState.trickHistory.length > 0 ? this.engineState.trickHistory[this.engineState.trickHistory.length - 1] : null;
    const lastCollectedScoreCards = lastCollected ? filterScoreCards(lastCollected.cards, this.engineState.ruleSet).map(toProtocolCard) : [];

    const recentPlays: RoomSnapshot["table"]["recentPlays"] = [];
    for (let trickIndex = 1; trickIndex <= this.engineState.trickHistory.length; trickIndex += 1) {
      const snapshot = this.engineState.trickHistory[trickIndex - 1];
      for (let playIndex = 0; playIndex < snapshot.plays.length; playIndex += 1) {
        const play = snapshot.plays[playIndex];
        recentPlays.push({
          id: `t${trickIndex}-${playIndex}-${play.playerId}-${play.kind}`,
          playerId: play.playerId,
          cards: play.kind === "play" ? play.cards.map(toProtocolCard) : [],
          comboType: play.kind === "play" ? (play.combo?.type ?? "normal") : "pass",
          playedAt: this.updatedAt,
          trickIndex
        });
      }
    }
    for (let playIndex = 0; playIndex < this.engineState.trick.plays.length; playIndex += 1) {
      const play = this.engineState.trick.plays[playIndex];
      recentPlays.push({
        id: `t${tableTrickIndex}-${playIndex}-${play.playerId}-${play.kind}`,
        playerId: play.playerId,
        cards: play.kind === "play" ? play.cards.map(toProtocolCard) : [],
        comboType: play.kind === "play" ? (play.combo?.type ?? "normal") : "pass",
        playedAt: this.updatedAt,
        trickIndex: tableTrickIndex
      });
    }

    const table = {
      trickIndex: tableTrickIndex,
      currentCards: this.engineState.trick.tableCards.map(toProtocolCard),
      currentComboType: this.engineState.trick.leadCombo?.type,
      currentTurnPlayerId: this.engineState.currentTurnPlayerId ?? undefined,
      trickLeaderPlayerId: this.engineState.trick.leaderPlayerId ?? undefined,
      recentPlays: recentPlays.slice(-MAX_RECENT_PLAYS),
      lastCollectedByPlayerId: lastCollected?.winnerPlayerId ?? undefined,
      lastCollectedScore: lastCollected?.gainedScore ?? undefined,
      lastCollectedCards: lastCollectedScoreCards.length > 0 ? lastCollectedScoreCards : undefined
    } satisfies RoomSnapshot["table"];

    const scorePiles = orderedPlayers.map((player) => {
      const enginePlayer = this.engineState.players[player.playerId];
      const pileCards = filterScoreCards(enginePlayer?.capturedCards ?? [], this.engineState.ruleSet).map(toProtocolCard);
      const recent =
        lastCollected?.winnerPlayerId === player.playerId
          ? filterScoreCards(lastCollected.cards, this.engineState.ruleSet).map(toProtocolCard)
          : [];

      return {
        playerId: player.playerId,
        score: enginePlayer?.score ?? 0,
        scoreCards: pileCards,
        recentScoreCards: recent
      } satisfies RoomSnapshot["scorePiles"][number];
    });

    const settlement =
      this.engineState.phase === "finished"
        ? buildSettlement(this.engineState, orderedPlayers, this.players.size === MAX_PLAYERS)
        : undefined;
    const bidding = this.buildBiddingView();
    const match = this.buildMatchView(orderedPlayers);

    return {
      roomId: this.roomId,
      phase: toRoomPhase(this.engineState, this.players.size, this.isMatchFinished()),
      rulePresetId: DEFAULT_RULE_PRESET,
      players,
      landlordPlayerId: this.engineState.landlordPlayerId ?? undefined,
      trick: {
        trickIndex: this.engineState.trickHistory.length + 1,
        currentTurnPlayerId: this.engineState.currentTurnPlayerId ?? undefined,
        trickLeaderPlayerId: this.engineState.trick.leaderPlayerId ?? undefined,
        lastPlay: lastPlayed?.combo
          ? {
              playerId: lastPlayed.playerId,
              cards: lastPlayed.cards.map(toProtocolCard),
              comboType: lastPlayed.combo.type,
              playedAt: this.updatedAt
            }
          : undefined,
        passStreak: this.engineState.trick.passStreak
      },
      table,
      scorePiles,
      settlement,
      bidding,
      match,
      actionDeadlineAt: this.actionDeadlineAt ?? undefined,
      bottomCards:
        viewerPlayerId && viewerPlayerId === this.engineState.landlordPlayerId ? this.bottomCards : undefined,
      myHand: viewerPlayerId ? this.engineState.players[viewerPlayerId]?.hand.map(toProtocolCard) ?? [] : undefined,
      updatedAt: this.updatedAt
    };
  }

  handleRequestReplay(_playerId: string): ReplayAck {
    if (this.engineState.phase !== "finished") {
      return { ok: false, code: "REPLAY_NOT_AVAILABLE", message: "Round is not finished." };
    }
    if (this.players.size !== MAX_PLAYERS) {
      return { ok: false, code: "REPLAY_NEED_FULL_ROOM", message: "Room is not full." };
    }

    this.clearAutoBotTimer();
    if (this.isMatchFinished()) {
      this.resetMatchProgress();
    }
    this.startRound();
    this.scheduleAutoTurns();
    this.touch();
    return { ok: true, roomId: this.roomId };
  }

  scheduleAutoTurns(): void {
    if (this.engineState.phase !== "playing" && this.engineState.phase !== "awaiting_first_player") {
      this.autoBotGuard = 0;
      return;
    }

    const turnPlayerId =
      this.engineState.phase === "awaiting_first_player"
        ? this.biddingState?.order[this.biddingState.currentIndex]
        : this.engineState.currentTurnPlayerId;
    if (!turnPlayerId || !this.botPlayerIds.has(turnPlayerId)) {
      this.autoBotGuard = 0;
      return;
    }

    if (this.autoBotTimer) {
      return;
    }

    if (this.autoBotGuard >= BOT_ACT_STEP_LIMIT) {
      return;
    }

    const delay = 600 + Math.floor(Math.random() * 600);
    this.autoBotTimer = setTimeout(() => {
      this.autoBotTimer = null;
      if (this.engineState.phase !== "playing" && this.engineState.phase !== "awaiting_first_player") {
        this.autoBotGuard = 0;
        return;
      }

      const playerId =
        this.engineState.phase === "awaiting_first_player"
          ? this.biddingState?.order[this.biddingState.currentIndex]
          : this.engineState.currentTurnPlayerId;
      if (!playerId || !this.botPlayerIds.has(playerId)) {
        this.autoBotGuard = 0;
        return;
      }

      this.autoBotGuard += 1;
      const acted =
        this.engineState.phase === "awaiting_first_player" ? this.performBotBid(playerId) : this.performBotTurn(playerId);
      if (acted) {
        this.broadcaster?.(
          this.buildSnapshot(),
          acted === "bid" ? "bid_landlord" : acted === "play" ? "play_cards" : "pass_turn"
        );
      }
      this.scheduleAutoTurns();
    }, delay);
  }

  private performBotTurn(playerId: string): "play" | "pass" | null {
    return this.performAutomatedTurn(playerId, false);
  }

  private performBotBid(playerId: string): "bid" | null {
    if (this.engineState.phase !== "awaiting_first_player" || !this.biddingState) {
      return null;
    }

    const player = this.engineState.players[playerId];
    if (!player) {
      return null;
    }

    const estimated = estimateBidScore(player.hand);
    const nextBid = estimated > this.biddingState.highestBid ? estimated : 0;
    const result = this.applyBidLandlord(playerId, nextBid);
    return result.ok ? "bid" : null;
  }

  private addDemoOpponents(): void {
    const botNames = ["PandaBot", "TigerBot"];
    for (const name of botNames) {
      const botId = randomUUID();
      const seat = this.nextSeat();
      this.players.set(botId, {
        playerId: botId,
        nickname: name,
        seat,
        isReady: true,
        isOnline: true,
        isTrustee: true,
        reconnectToken: randomUUID(),
        isBot: true,
        avatarKey: name === "PandaBot" ? "panda" : name === "TigerBot" ? "tiger" : "bot"
      });
      this.botPlayerIds.add(botId);
    }
  }

  private startRound(): void {
    this.clearAutoBotTimer();
    const orderedPlayers = this.getOrderedPlayers();
    const playerIds = orderedPlayers.map((player) => player.playerId);
    const seed = `${this.roomId}-${this.dealCounter}-${Date.now()}`;
    this.dealCounter += 1;
    this.currentRound += 1;
    let state = reduceEngineState(this.engineState, {
      type: "start_round",
      playerIds,
      seed
    });

    if (state.lastError) {
      throw new Error(state.lastError);
    }

    this.bottomCards = state.kittyCards.map(toProtocolCard);

    this.engineState = state;
    this.biddingState = {
      order: rotatePlayerOrder(playerIds, (this.currentRound - 1) % playerIds.length),
      currentIndex: 0,
      highestBid: 0,
      highestBidPlayerId: null,
      history: [],
    };
    this.ensureMatchStandings(playerIds);
    this.updateActionDeadline();
    this.lastSettledRound = Math.min(this.lastSettledRound, this.currentRound - 1);
  }

  private getOrderedPlayers(): InternalPlayerState[] {
    return [...this.players.values()].sort((a, b) => a.seat - b.seat);
  }

  private findClaimableBot(preferredSeat?: 0 | 1 | 2): InternalPlayerState | null {
    const bots = [...this.players.values()].filter((player) => player.isBot);
    if (typeof preferredSeat === "number") {
      const preferred = bots.find((player) => player.seat === preferredSeat);
      if (preferred) {
        return preferred;
      }
    }
    return bots[0] ?? null;
  }

  private claimBotSeat(bot: InternalPlayerState, nickname: string, socketId: string): JoinResult {
    this.botPlayerIds.delete(bot.playerId);
    bot.nickname = nickname;
    bot.isBot = false;
    bot.isTrustee = false;
    bot.isOnline = true;
    bot.reconnectToken = randomUUID();
    bot.avatarKey = "hero";
    this.bindPlayerSocket(bot, socketId);
    this.clearAutoBotTimer();
    this.scheduleAutoTurns();
    this.touch();
    this.log("info", "bot seat claimed by human", {
      action: "claim_bot_seat",
      playerId: bot.playerId,
      seat: bot.seat,
      nickname,
    });

    return {
      ok: true,
      roomId: this.roomId,
      playerId: bot.playerId,
      reconnectToken: bot.reconnectToken,
      snapshot: this.buildSnapshot(bot.playerId),
    };
  }

  private nextSeat(): 0 | 1 | 2 {
    for (const seat of [0, 1, 2] as const) {
      const occupied = [...this.players.values()].some((player) => player.seat === seat);
      if (!occupied) {
        return seat;
      }
    }
    return 0;
  }

  private touch(): void {
    this.updatedAt = Date.now();
    this.onStateChanged?.(this.roomId);
  }

  getCachedClientActionAck(
    playerId: string,
    action: IdempotentActionName,
    clientActionId?: string
  ): CachedClientActionAck | null {
    if (!clientActionId) {
      return null;
    }
    const playerCache = this.clientActionCache.get(playerId);
    if (!playerCache) {
      return null;
    }
    return playerCache.get(`${action}:${clientActionId}`) ?? null;
  }

  rememberClientActionAck(
    playerId: string,
    action: IdempotentActionName,
    clientActionId: string | undefined,
    ack: CachedClientActionAck
  ): void {
    if (!clientActionId) {
      return;
    }
    let playerCache = this.clientActionCache.get(playerId);
    if (!playerCache) {
      playerCache = new Map<string, CachedClientActionAck>();
      this.clientActionCache.set(playerId, playerCache);
    }
    playerCache.set(`${action}:${clientActionId}`, ack);
    while (playerCache.size > 48) {
      const oldestKey = playerCache.keys().next().value as string | undefined;
      if (!oldestKey) {
        break;
      }
      playerCache.delete(oldestKey);
    }
  }

  private bindPlayerSocket(player: InternalPlayerState, socketId: string): void {
    if (player.socketId && player.socketId !== socketId) {
      this.playerIdBySocketId.delete(player.socketId);
    }
    player.socketId = socketId;
    player.isOnline = true;
    if (!player.isBot) {
      player.isTrustee = false;
    }
    this.playerIdBySocketId.set(socketId, player.playerId);
    this.refreshVacancyMarker();
  }

  private getOnlineHumanCount(): number {
    let count = 0;
    for (const player of this.players.values()) {
      if (!player.isBot && player.isOnline) {
        count += 1;
      }
    }
    return count;
  }

  private refreshVacancyMarker(): void {
    if (this.getOnlineHumanCount() > 0) {
      this.lastHumanVacantAt = null;
      return;
    }
    this.lastHumanVacantAt ??= Date.now();
  }

  private log(level: "info" | "warn", message: string, details?: Record<string, unknown>): void {
    this.logEvent?.({
      ...this.getDebugState(),
      level,
      message,
      action: typeof details?.action === "string" ? details.action : undefined,
      playerId: typeof details?.playerId === "string" ? details.playerId : undefined,
      details,
    });
  }

  private clearAutoBotTimer(): void {
    if (this.autoBotTimer) {
      clearTimeout(this.autoBotTimer);
      this.autoBotTimer = null;
    }
  }

  private clearActionDeadlineTimer(): void {
    if (this.actionDeadlineTimer) {
      clearTimeout(this.actionDeadlineTimer);
      this.actionDeadlineTimer = null;
    }
  }

  private scheduleActionDeadlineTimer(): void {
    this.clearActionDeadlineTimer();
    if (!this.actionDeadlineAt) {
      return;
    }

    const delayMs = Math.max(0, this.actionDeadlineAt - Date.now());
    this.actionDeadlineTimer = setTimeout(() => {
      this.actionDeadlineTimer = null;
      this.handleActionDeadline();
    }, delayMs);
  }

  private handleActionDeadline(): void {
    if (!this.actionDeadlineAt || this.actionDeadlineAt > Date.now()) {
      this.scheduleActionDeadlineTimer();
      return;
    }

    if (this.engineState.phase === "awaiting_first_player" && this.biddingState) {
      const playerId = this.biddingState.order[this.biddingState.currentIndex];
      if (!playerId) {
        return;
      }
      const player = this.players.get(playerId);
      if (player && !player.isBot) {
        player.isTrustee = true;
      }
      this.log("warn", "action deadline auto bid", {
        action: "deadline_auto_bid",
        playerId,
        bid: 0,
        isBot: Boolean(player?.isBot),
      });
      const result = this.applyBidLandlord(playerId, 0);
      if (result.ok) {
        this.broadcaster?.(this.buildSnapshot(), "bid_landlord");
      } else {
        this.log("warn", "action deadline auto bid rejected", {
          action: "deadline_auto_bid_rejected",
          playerId,
          code: result.code,
          message: result.message,
        });
      }
      return;
    }

    if (this.engineState.phase !== "playing" || !this.engineState.currentTurnPlayerId) {
      return;
    }

    const playerId = this.engineState.currentTurnPlayerId;
    const player = this.players.get(playerId);
    if (player && !player.isBot) {
      player.isTrustee = true;
    }
    this.log("warn", "action deadline auto turn", {
      action: "deadline_auto_turn",
      playerId,
      isBot: Boolean(player?.isBot),
    });

    const acted = this.performAutomatedTurn(playerId, Boolean(player && !player.isBot));
    if (!acted) {
      this.log("warn", "action deadline auto turn skipped", {
        action: "deadline_auto_turn_skipped",
        playerId,
      });
      return;
    }

    this.broadcaster?.(this.buildSnapshot(), acted === "play" ? "play_cards" : "pass_turn");
    this.scheduleAutoTurns();
  }

  private syncAfterTurnProgress(): void {
    this.updateActionDeadline();
    this.finalizeRoundIfNeeded();
    this.touch();
  }

  private performAutomatedTurn(playerId: string, markTrustee: boolean): "play" | "pass" | null {
    const player = this.engineState.players[playerId];
    if (!player) {
      return null;
    }
    if (markTrustee) {
      const participant = this.players.get(playerId);
      if (participant && !participant.isBot) {
        participant.isTrustee = true;
      }
    }

    const candidates = buildLegalBotCandidates(player.hand, this.engineState.trick.leadCombo, this.engineState.ruleSet);
    if (candidates.length === 0) {
      const passState = reduceEngineState(this.engineState, {
        type: "pass_turn",
        playerId
      });
      if (passState.lastError) {
        return null;
      }
      this.engineState = passState;
      this.syncAfterTurnProgress();
      return "pass";
    }

    const chosen = chooseBotCandidate(
      candidates,
      Boolean(this.engineState.trick.leadCombo),
      this.engineState.trick.tableCards,
      this.engineState.ruleSet
    );
    const playState = reduceEngineState(this.engineState, {
      type: "play_cards",
      playerId,
      cardIds: chosen.cards.map((card) => card.id)
    });

    if (playState.lastError) {
      const fallback = reduceEngineState(this.engineState, {
        type: "pass_turn",
        playerId
      });
      if (fallback.lastError) {
        return null;
      }
      this.engineState = fallback;
      this.syncAfterTurnProgress();
      return "pass";
    }

    this.engineState = playState;
    this.syncAfterTurnProgress();
    return "play";
  }

  private finishBidding(): void {
    if (!this.biddingState) {
      return;
    }
    const fallbackPlayerId = this.biddingState.order[0];
    const landlordPlayerId = this.biddingState.highestBidPlayerId ?? fallbackPlayerId;
    const state = reduceEngineState(this.engineState, {
      type: "set_first_player",
      playerId: landlordPlayerId,
      takeKitty: true,
    });
    if (state.lastError) {
      throw new Error(state.lastError);
    }
    this.engineState = state;
    this.biddingState = null;
    this.updateActionDeadline();
  }

  private updateActionDeadline(): void {
    this.clearActionDeadlineTimer();
    const hasActiveTurn =
      this.engineState.phase === "playing"
        ? Boolean(this.engineState.currentTurnPlayerId)
        : this.engineState.phase === "awaiting_first_player"
          ? Boolean(this.biddingState?.order[this.biddingState.currentIndex])
          : false;
    this.actionDeadlineAt = hasActiveTurn ? Date.now() + TURN_DURATION_MS : null;
    this.scheduleActionDeadlineTimer();
  }

  private ensureMatchStandings(playerIds: string[]): void {
    for (const playerId of playerIds) {
      if (!this.matchStandings.has(playerId)) {
        this.matchStandings.set(playerId, {
          totalScore: 0,
          roundWins: 0,
          landlordWins: 0,
        });
      }
    }
  }

  private finalizeRoundIfNeeded(): void {
    if (this.engineState.phase !== "finished" || this.lastSettledRound === this.currentRound) {
      return;
    }

    const winnerPlayerId = resolveRoundWinnerId(this.engineState);
    for (const playerId of this.engineState.playerOrder) {
      const standing = this.matchStandings.get(playerId) ?? { totalScore: 0, roundWins: 0, landlordWins: 0 };
      const playerScore = this.engineState.players[playerId]?.score ?? 0;
      this.matchStandings.set(playerId, {
        totalScore: standing.totalScore + playerScore,
        roundWins: standing.roundWins + (playerId === winnerPlayerId ? 1 : 0),
        landlordWins:
          standing.landlordWins + (playerId === winnerPlayerId && playerId === this.engineState.landlordPlayerId ? 1 : 0),
      });
    }

    this.actionDeadlineAt = null;
    this.clearActionDeadlineTimer();
    this.lastSettledRound = this.currentRound;
  }

  private buildBiddingView(): RoomSnapshot["bidding"] | undefined {
    if (this.engineState.phase !== "awaiting_first_player" || !this.biddingState) {
      return undefined;
    }
    return {
      currentBidPlayerId: this.biddingState.order[this.biddingState.currentIndex],
      highestBid: this.biddingState.highestBid,
      highestBidPlayerId: this.biddingState.highestBidPlayerId ?? undefined,
      availableBids: [0, 1, 2, 3].filter((bid) => bid === 0 || bid > this.biddingState!.highestBid),
      history: this.biddingState.history,
      deadlineAt: this.actionDeadlineAt ?? undefined,
    };
  }

  private buildMatchView(orderedPlayers: InternalPlayerState[]): MatchPublicView {
    const standings = orderedPlayers.map((player) => {
      const standing = this.matchStandings.get(player.playerId) ?? {
        totalScore: 0,
        roundWins: 0,
        landlordWins: 0,
      };
      return {
        playerId: player.playerId,
        nickname: player.nickname,
        totalScore: standing.totalScore,
        roundWins: standing.roundWins,
        landlordWins: standing.landlordWins,
      };
    });
    const topWins = standings.reduce((max, player) => Math.max(max, player.roundWins), 0);
    return {
      currentRound: this.currentRound,
      maxRounds: MATCH_MAX_ROUNDS,
      targetRoundWins: MATCH_TARGET_WINS,
      isMatchPoint: topWins >= MATCH_TARGET_WINS - 1,
      players: standings,
    };
  }

  private isMatchFinished(): boolean {
    if (this.currentRound >= MATCH_MAX_ROUNDS) {
      return true;
    }
    for (const standing of this.matchStandings.values()) {
      if (standing.roundWins >= MATCH_TARGET_WINS) {
        return true;
      }
    }
    return false;
  }

  private resetMatchProgress(): void {
    this.currentRound = 0;
    this.lastSettledRound = 0;
    this.matchStandings.clear();
  }

  toPersistedState(): PersistedRoomState {
    return {
      version: 1,
      roomId: this.roomId,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      dealCounter: this.dealCounter,
      currentRound: this.currentRound,
      lastSettledRound: this.lastSettledRound,
      autoBotGuard: this.autoBotGuard,
      actionDeadlineAt: this.actionDeadlineAt,
      biddingState: this.biddingState,
      matchStandings: [...this.matchStandings.entries()],
      lastHumanVacantAt: this.lastHumanVacantAt,
      players: [...this.players.values()],
      engineState: this.engineState,
      bottomCards: this.bottomCards,
    };
  }

  static fromPersistedState(
    state: PersistedRoomState,
    logEvent?: (entry: RoomLogEntry) => void,
    onStateChanged?: (roomId: string) => void
  ): MemoryRoom {
    const room = new MemoryRoom(state.roomId, logEvent, onStateChanged);
    (room as { createdAt: number }).createdAt = Number(state.createdAt) || Date.now();
    room.updatedAt = Number(state.updatedAt) || Date.now();
    room.dealCounter = Number(state.dealCounter) || 0;
    room.currentRound = Number(state.currentRound) || 0;
    room.lastSettledRound = Number(state.lastSettledRound) || 0;
    room.autoBotGuard = Number(state.autoBotGuard) || 0;
    room.actionDeadlineAt = typeof state.actionDeadlineAt === "number" ? state.actionDeadlineAt : null;
    room.biddingState = state.biddingState ?? null;
    room.lastHumanVacantAt = typeof state.lastHumanVacantAt === "number" ? state.lastHumanVacantAt : null;
    room.bottomCards = Array.isArray(state.bottomCards) ? state.bottomCards : [];
    room.engineState = state.engineState ?? createInitialState(THREE_PLAYER_LANDLORD_510K);

    room.players.clear();
    room.botPlayerIds.clear();
    room.playerIdBySocketId.clear();
    for (const player of state.players ?? []) {
      if (!player?.playerId) {
        continue;
      }
      const normalizedPlayer: InternalPlayerState = {
        ...player,
        socketId: undefined,
        isOnline: player.isBot ? player.isOnline : false,
        isTrustee: player.isBot ? player.isTrustee : false,
      };
      room.players.set(normalizedPlayer.playerId, normalizedPlayer);
      if (normalizedPlayer.isBot) {
        room.botPlayerIds.add(normalizedPlayer.playerId);
      }
    }

    room.matchStandings.clear();
    for (const [playerId, standing] of state.matchStandings ?? []) {
      if (!playerId || !standing) {
        continue;
      }
      room.matchStandings.set(playerId, {
        totalScore: Number(standing.totalScore) || 0,
        roundWins: Number(standing.roundWins) || 0,
        landlordWins: Number(standing.landlordWins) || 0,
      });
    }
    room.refreshVacancyMarker();
    if (room.actionDeadlineAt) {
      room.scheduleActionDeadlineTimer();
    } else {
      room.updateActionDeadline();
    }
    room.scheduleAutoTurns();
    return room;
  }
}

export class MemoryRoomStore {
  private readonly rooms = new Map<string, MemoryRoom>();
  private readonly logEvent: ((entry: RoomLogEntry) => void) | null;
  private readonly persistenceFilePath: string | null;
  private readonly flushDebounceMs: number;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private lastLoadedAt: number | null = null;
  private lastFlushedAt: number | null = null;

  constructor(logEvent?: (entry: RoomLogEntry) => void, options?: MemoryRoomStoreOptions) {
    this.logEvent = logEvent ?? null;
    this.persistenceFilePath = options?.persistenceFilePath?.trim() || null;
    this.flushDebounceMs = Math.max(200, options?.flushDebounceMs ?? 1200);
    this.loadPersistedRooms();
  }

  getOrCreate(roomId?: string): MemoryRoom {
    const id = roomId && roomId.trim().length > 0 ? roomId : this.generateRoomId();
    const existing = this.rooms.get(id);
    if (existing) {
      return existing;
    }
    const room = new MemoryRoom(id, this.logEvent ?? undefined, () => this.schedulePersist());
    this.rooms.set(id, room);
    this.schedulePersist();
    return room;
  }

  get(roomId: string): MemoryRoom | undefined {
    return this.rooms.get(roomId);
  }

  pruneInactiveRooms(inactiveTtlMs: number, now = Date.now()): string[] {
    const prunedRoomIds: string[] = [];
    for (const [roomId, room] of this.rooms.entries()) {
      if (!room.isPruneEligible(now, inactiveTtlMs)) {
        continue;
      }
      room.dispose();
      this.rooms.delete(roomId);
      prunedRoomIds.push(roomId);
      this.logEvent?.({
        ...room.getDebugState(),
        level: "info",
        message: "room pruned",
        action: "room_pruned",
        details: {
          inactiveTtlMs,
        },
      });
    }
    if (prunedRoomIds.length > 0) {
      this.schedulePersist();
    }
    return prunedRoomIds;
  }

  getDebugState(): RoomStoreDebugState {
    return {
      roomCount: this.rooms.size,
      roomIds: [...this.rooms.keys()],
      persistenceFilePath: this.persistenceFilePath,
      dirty: this.dirty,
      lastLoadedAt: this.lastLoadedAt,
      lastFlushedAt: this.lastFlushedAt,
    };
  }

  getRoomDebugStates(): RoomDebugState[] {
    return [...this.rooms.values()].map((room) => room.getDebugState());
  }

  dispose(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.flushPersistedRooms();
  }

  private generateRoomId(): string {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  private loadPersistedRooms(): void {
    if (!this.persistenceFilePath || !existsSync(this.persistenceFilePath)) {
      return;
    }
    try {
      const raw = readFileSync(this.persistenceFilePath, "utf8");
      const payload = JSON.parse(raw) as PersistedRoomStorePayload;
      if (payload.version !== 1 || !Array.isArray(payload.rooms)) {
        return;
      }
      for (const roomState of payload.rooms) {
        if (!roomState || roomState.version !== 1 || typeof roomState.roomId !== "string") {
          continue;
        }
        const room = MemoryRoom.fromPersistedState(roomState, this.logEvent ?? undefined, () => this.schedulePersist());
        this.rooms.set(room.roomId, room);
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
      this.flushPersistedRooms();
    }, this.flushDebounceMs);
    this.persistTimer.unref?.();
  }

  private flushPersistedRooms(): void {
    if (!this.persistenceFilePath || !this.dirty) {
      return;
    }
    try {
      mkdirSync(dirname(this.persistenceFilePath), { recursive: true });
      const payload: PersistedRoomStorePayload = {
        version: 1,
        updatedAt: Date.now(),
        rooms: [...this.rooms.values()].map((room) => room.toPersistedState()),
      };
      const tempFile = `${this.persistenceFilePath}.tmp`;
      writeFileSync(tempFile, JSON.stringify(payload), "utf8");
      renameSync(tempFile, this.persistenceFilePath);
      this.dirty = false;
      this.lastFlushedAt = Date.now();
    } catch {
      // ignore persistence failures; in-memory rooms still work
    }
  }
}

function buildLegalBotCandidates(hand: CoreCard[], leadCombo: Combo | null, ruleSet: GameRuleSet): BotCandidate[] {
  const rawCandidates = enumerateHintCards(hand);
  const unique = new Map<string, BotCandidate>();

  for (const raw of rawCandidates) {
    const combo = detectCombo(raw, ruleSet);
    if (!combo) {
      continue;
    }
    if (!canBeatLeadCombo(combo, leadCombo, ruleSet)) {
      continue;
    }
    const key = combo.cards.map((card) => card.id).sort().join("|");
    if (!unique.has(key)) {
      unique.set(key, { cards: combo.cards, combo });
    }
  }

  return [...unique.values()];
}

function chooseBotCandidate(
  candidates: BotCandidate[],
  isFollowing: boolean,
  tableCards: CoreCard[],
  ruleSet: GameRuleSet
): BotCandidate {
  const tableScore = scoreCards(tableCards, ruleSet);
  const byTypePriority: Record<Combo["type"], number> = {
    single: 1,
    pair: 2,
    triple: 3,
    triple_with_single: 4,
    triple_with_pair: 4,
    straight: 5,
    consecutive_pairs: 6,
    airplane: 6,
    airplane_with_singles: 7,
    airplane_with_pairs: 8,
    four_with_two_singles: 9,
    four_with_two_pairs: 10,
    unsuited_510k: 11,
    suited_510k: 12,
    bomb: 13,
    joker_bomb: 14
  };

  const sorted = [...candidates].sort((a, b) => {
    const aIsResource = isResourceCombo(a.combo.type);
    const bIsResource = isResourceCombo(b.combo.type);
    if (aIsResource !== bIsResource) {
      // Protect high-impact combos unless table score is high or we must follow.
      if (tableScore < 15 && isFollowing) {
        return aIsResource ? 1 : -1;
      }
    }

    const aPriority = byTypePriority[a.combo.type];
    const bPriority = byTypePriority[b.combo.type];
    if (aPriority !== bPriority) {
      return aPriority - bPriority;
    }
    if (a.combo.mainRankValue !== b.combo.mainRankValue) {
      return a.combo.mainRankValue - b.combo.mainRankValue;
    }
    return a.combo.length - b.combo.length;
  });

  if (!isFollowing) {
    const nonBomb = sorted.find((item) => item.combo.type !== "bomb" && item.combo.type !== "joker_bomb");
    return nonBomb ?? sorted[0];
  }

  return sorted[0];
}

function isResourceCombo(type: Combo["type"]): boolean {
  return type === "bomb" || type === "joker_bomb" || type === "suited_510k" || type === "unsuited_510k";
}

function enumerateHintCards(hand: CoreCard[]): CoreCard[][] {
  const sorted = sortCardsByRank(hand);
  const byRank = groupByRank(sorted);
  const candidates: CoreCard[][] = [];

  const suited510k = build510KCandidates(sorted, true);
  const mixed510k = build510KCandidates(sorted, false);
  candidates.push(...suited510k, ...mixed510k);

  const tripleWithPairs = buildTripleWithPairCandidates(byRank);
  candidates.push(...tripleWithPairs);

  const tripleWithSingles = buildTripleWithSingleCandidates(byRank);
  candidates.push(...tripleWithSingles);

  const consecutivePairs = buildConsecutivePairsCandidates(byRank);
  candidates.push(...consecutivePairs);

  const straights = buildStraightCandidates(sorted);
  candidates.push(...straights);

  const airplanes = buildAirplaneCandidates(byRank);
  const airplanesWithSingles = buildAirplaneWithSinglesCandidates(byRank);
  const airplanesWithPairs = buildAirplaneWithPairsCandidates(byRank);
  const fourWithTwoSingles = buildFourWithTwoSinglesCandidates(byRank);
  const fourWithTwoPairs = buildFourWithTwoPairsCandidates(byRank);
  candidates.push(...airplanes, ...airplanesWithSingles, ...airplanesWithPairs, ...fourWithTwoSingles, ...fourWithTwoPairs);

  for (const card of sorted) {
    candidates.push([card]);
  }

  for (const cards of byRank.values()) {
    if (cards.length >= 2) {
      candidates.push(cards.slice(0, 2));
    }
    if (cards.length >= 3) {
      candidates.push(cards.slice(0, 3));
    }
    if (cards.length >= 4) {
      candidates.push(cards.slice(0, 4));
    }
  }

  return candidates;
}

function buildTripleWithPairCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const triples = [...byRank.entries()].filter(([, cards]) => cards.length >= 3).map(([rank]) => rank);
  const pairs = [...byRank.entries()].filter(([, cards]) => cards.length >= 2).map(([rank]) => rank);
  const results: CoreCard[][] = [];

  for (const tripleRank of triples) {
    const tripleCards = (byRank.get(tripleRank) ?? []).slice(0, 3);
    if (tripleCards.length < 3) {
      continue;
    }
    for (const pairRank of pairs) {
      if (pairRank === tripleRank) {
        continue;
      }
      const pairCards = (byRank.get(pairRank) ?? []).slice(0, 2);
      if (pairCards.length < 2) {
        continue;
      }
      results.push(sortCardsByRank([...tripleCards, ...pairCards]));
    }
  }

  return results;
}

function buildTripleWithSingleCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const triples = [...byRank.entries()].filter(([, cards]) => cards.length >= 3).map(([rank]) => rank);
  const singles = [...byRank.values()].flatMap((cards) => cards);
  const results: CoreCard[][] = [];

  for (const tripleRank of triples) {
    const tripleCards = (byRank.get(tripleRank) ?? []).slice(0, 3);
    if (tripleCards.length < 3) {
      continue;
    }
    for (const single of singles) {
      if (single.rank === tripleRank) {
        continue;
      }
      results.push(sortCardsByRank([...tripleCards, single]));
    }
  }

  return results;
}

function buildConsecutivePairsCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const pairRanks = [...byRank.entries()]
    .filter(([rank, cards]) => cards.length >= 2 && rank !== "2" && rank !== "BJ" && rank !== "RJ")
    .map(([rank]) => rank)
    .sort((a, b) => getRankValue(a) - getRankValue(b));

  const results: CoreCard[][] = [];
  if (pairRanks.length < 3) {
    return results;
  }

  let start = 0;
  while (start < pairRanks.length) {
    let end = start + 1;
    while (end < pairRanks.length && getRankValue(pairRanks[end]) === getRankValue(pairRanks[end - 1]) + 1) {
      end += 1;
    }

    const run = pairRanks.slice(start, end);
    if (run.length >= 3) {
      for (let i = 0; i < run.length; i += 1) {
        for (let len = 3; len <= run.length - i; len += 1) {
          const slice = run.slice(i, i + len);
          const cards: CoreCard[] = [];
          for (const rank of slice) {
            const pair = (byRank.get(rank) ?? []).slice(0, 2);
            if (pair.length < 2) {
              break;
            }
            cards.push(...pair);
          }
          if (cards.length === slice.length * 2) {
            results.push(sortCardsByRank(cards));
          }
        }
      }
    }

    start = end;
  }

  return results;
}

function buildStraightCandidates(hand: CoreCard[]): CoreCard[][] {
  const valid = hand.filter((card) => card.rank !== "2" && card.rank !== "BJ" && card.rank !== "RJ");
  const bestByRank = new Map<CardRank, CoreCard>();

  for (const card of valid) {
    if (!bestByRank.has(card.rank)) {
      bestByRank.set(card.rank, card);
    }
  }

  const unique = [...bestByRank.values()].sort((a, b) => getRankValue(a.rank) - getRankValue(b.rank));
  const results: CoreCard[][] = [];

  for (let start = 0; start < unique.length; start += 1) {
    const seq: CoreCard[] = [unique[start]];
    for (let i = start + 1; i < unique.length; i += 1) {
      const prev = unique[i - 1];
      const current = unique[i];
      if (getRankValue(current.rank) === getRankValue(prev.rank) + 1) {
        seq.push(current);
        if (seq.length >= 5) {
          results.push([...seq]);
        }
      } else if (getRankValue(current.rank) > getRankValue(prev.rank) + 1) {
        break;
      }
    }
  }

  return results;
}

function buildAirplaneCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const tripleRanks = [...byRank.entries()]
    .filter(([rank, cards]) => cards.length >= 3 && rank !== "2" && rank !== "BJ" && rank !== "RJ")
    .map(([rank]) => rank)
    .sort((a, b) => getRankValue(a) - getRankValue(b));

  const results: CoreCard[][] = [];
  for (let start = 0; start < tripleRanks.length; start += 1) {
    let end = start + 1;
    while (end < tripleRanks.length && getRankValue(tripleRanks[end]) === getRankValue(tripleRanks[end - 1]) + 1) {
      end += 1;
    }

    const run = tripleRanks.slice(start, end);
    if (run.length >= 2) {
      for (let offset = 0; offset < run.length; offset += 1) {
        for (let len = 2; len <= run.length - offset; len += 1) {
          const cards: CoreCard[] = [];
          for (const rank of run.slice(offset, offset + len)) {
            cards.push(...(byRank.get(rank) ?? []).slice(0, 3));
          }
          if (cards.length === len * 3) {
            results.push(sortCardsByRank(cards));
          }
        }
      }
    }

    start = end - 1;
  }

  return results;
}

function buildAirplaneWithSinglesCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const airplanes = buildAirplaneCandidates(byRank);
  const allCards = [...byRank.values()].flatMap((cards) => cards);
  const results: CoreCard[][] = [];

  for (const airplane of airplanes) {
    const usedIds = new Set(airplane.map((card) => card.id));
    const sequenceLength = airplane.length / 3;
    const remaining = allCards.filter((card) => !usedIds.has(card.id));
    if (remaining.length < sequenceLength) {
      continue;
    }
    for (const attachment of combineCards(remaining, sequenceLength)) {
      results.push(sortCardsByRank([...airplane, ...attachment]));
    }
  }

  return results;
}

function buildAirplaneWithPairsCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const airplanes = buildAirplaneCandidates(byRank);
  const results: CoreCard[][] = [];

  for (const airplane of airplanes) {
    const usedRanks = new Set(airplane.map((card) => card.rank));
    const sequenceLength = airplane.length / 3;
    const pairGroups = [...byRank.entries()]
      .filter(([rank, cards]) => !usedRanks.has(rank) && cards.length >= 2)
      .sort(([rankA], [rankB]) => getRankValue(rankA) - getRankValue(rankB))
      .map(([, cards]) => cards.slice(0, 2));
    if (pairGroups.length < sequenceLength) {
      continue;
    }

    for (const attachment of combineSelections(pairGroups, sequenceLength)) {
      results.push(sortCardsByRank([...airplane, ...attachment.flatMap((group) => group)]));
    }
  }

  return results;
}

function buildFourWithTwoSinglesCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const fourRanks = [...byRank.entries()].filter(([, cards]) => cards.length >= 4).map(([rank]) => rank);
  const allCards = [...byRank.values()].flatMap((cards) => cards);
  const results: CoreCard[][] = [];

  for (const fourRank of fourRanks) {
    const fourCards = (byRank.get(fourRank) ?? []).slice(0, 4);
    const remaining = allCards.filter((card) => card.rank !== fourRank);
    if (remaining.length < 2) {
      continue;
    }
    for (const attachment of combineCards(remaining, 2)) {
      results.push(sortCardsByRank([...fourCards, ...attachment]));
    }
  }

  return results;
}

function buildFourWithTwoPairsCandidates(byRank: Map<CardRank, CoreCard[]>): CoreCard[][] {
  const fourRanks = [...byRank.entries()].filter(([, cards]) => cards.length >= 4).map(([rank]) => rank);
  const results: CoreCard[][] = [];

  for (const fourRank of fourRanks) {
    const fourCards = (byRank.get(fourRank) ?? []).slice(0, 4);
    const pairGroups = [...byRank.entries()]
      .filter(([rank, cards]) => rank !== fourRank && cards.length >= 2)
      .sort(([rankA], [rankB]) => getRankValue(rankA) - getRankValue(rankB))
      .map(([, cards]) => cards.slice(0, 2));
    if (pairGroups.length < 2) {
      continue;
    }

    for (const attachment of combineSelections(pairGroups, 2)) {
      results.push(sortCardsByRank([...fourCards, ...attachment.flatMap((group) => group)]));
    }
  }

  return results;
}

function combineSelections<T>(items: T[], count: number): T[][] {
  const results: T[][] = [];
  const current: T[] = [];

  const dfs = (start: number) => {
    if (current.length === count) {
      results.push([...current]);
      return;
    }
    for (let index = start; index < items.length; index += 1) {
      current.push(items[index]);
      dfs(index + 1);
      current.pop();
    }
  };

  dfs(0);
  return results;
}

function combineCards(cards: CoreCard[], count: number): CoreCard[][] {
  return combineSelections(cards, count);
}

function build510KCandidates(hand: CoreCard[], sameSuitOnly: boolean): CoreCard[][] {
  const fives = hand.filter((card) => card.rank === "5" && card.suit !== "joker");
  const tens = hand.filter((card) => card.rank === "10" && card.suit !== "joker");
  const kings = hand.filter((card) => card.rank === "K" && card.suit !== "joker");
  const results: CoreCard[][] = [];

  for (const five of fives) {
    for (const ten of tens) {
      for (const king of kings) {
        const sameSuit = five.suit === ten.suit && ten.suit === king.suit;
        if (sameSuitOnly && !sameSuit) {
          continue;
        }
        if (!sameSuitOnly && sameSuit) {
          continue;
        }
        results.push(sortCardsByRank([five, ten, king]));
      }
    }
  }

  return results;
}

function groupByRank(cards: CoreCard[]): Map<CardRank, CoreCard[]> {
  const map = new Map<CardRank, CoreCard[]>();
  for (const card of cards) {
    const group = map.get(card.rank) ?? [];
    group.push(card);
    map.set(card.rank, group);
  }
  return map;
}

function toRoomPhase(state: EngineState, playerCount: number, matchFinished: boolean): RoomPhase {
  if (playerCount < MAX_PLAYERS) {
    return "waiting";
  }
  if (state.phase === "finished") {
    return matchFinished ? "match_settlement" : "round_settlement";
  }
  if (state.phase === "not_started" || state.phase === "awaiting_first_player") {
    return state.phase === "awaiting_first_player" ? "bidding" : "dealing";
  }
  return "playing";
}

function toProtocolCard(card: CoreCard): GameCard {
  return {
    id: card.id,
    rank: card.rank as GameCard["rank"],
    suit: card.suit as GameCard["suit"]
  };
}

function filterScoreCards(cards: CoreCard[], ruleSet: GameRuleSet): CoreCard[] {
  const scoringRanks = new Set(ruleSet.scoring.scoreCards.map((entry) => entry.rank));
  return cards.filter((card) => scoringRanks.has(card.rank as "5" | "10" | "K"));
}

function buildSettlement(
  state: EngineState,
  orderedPlayers: InternalPlayerState[],
  canReplay: boolean
): RoomSnapshot["settlement"] {
  const players = orderedPlayers.map((player) => {
    const enginePlayer = state.players[player.playerId];
    const capturedScoreCards = filterScoreCards(enginePlayer?.capturedCards ?? [], state.ruleSet).map(toProtocolCard);
    return {
      playerId: player.playerId,
      nickname: player.nickname,
      score: enginePlayer?.score ?? 0,
      handCount: enginePlayer?.hand.length ?? 0,
      capturedScoreCards
    };
  });

  const topScore = players.reduce((max, p) => Math.max(max, p.score), -Infinity);
  const tied = players.filter((p) => p.score === topScore);
  let winnerPlayerId: string | undefined;
  if (tied.length === 1) {
    winnerPlayerId = tied[0].playerId;
  } else if (state.winnerPlayerId && tied.some((p) => p.playerId === state.winnerPlayerId)) {
    winnerPlayerId = state.winnerPlayerId;
  } else {
    const byHand = [...tied].sort((a, b) => a.handCount - b.handCount);
    winnerPlayerId = byHand[0]?.playerId;
  }

  return {
    winnerPlayerId,
    players,
    canReplay
  };
}

function describeHint(comboType: string): string {
  switch (comboType) {
    case "suited_510k":
      return "同花 510K，强力爆发。";
    case "unsuited_510k":
      return "副 510K，可以直接压制。";
    case "bomb":
      return "炸弹，适合抢回牌权。";
    case "joker_bomb":
      return "王炸，留到关键回合。";
    case "consecutive_pairs":
      return "连对，稳稳推进节奏。";
    case "triple_with_single":
      return "三带一，适合稳拿牌权。";
    case "triple_with_pair":
      return "三带对，控制节奏。";
    case "airplane":
      return "飞机，连续施压。";
    case "airplane_with_singles":
      return "飞机带单，火力全开。";
    case "airplane_with_pairs":
      return "飞机带对，适合连续压制。";
    case "four_with_two_singles":
      return "四带二，强势反打。";
    case "four_with_two_pairs":
      return "四带两对，牌权非常硬。";
    case "pair":
      return "对子，稳住节奏。";
    case "triple":
      return "三张，试探与控节奏。";
    case "straight":
      return "顺子，抢节奏。";
    default:
      return "先用小牌试探。";
  }
}

function resolveRoundWinnerId(state: EngineState): string | null {
  const ordered = state.playerOrder.map((playerId) => ({
    playerId,
    score: state.players[playerId]?.score ?? 0,
    handCount: state.players[playerId]?.hand.length ?? 0,
  }));
  const topScore = ordered.reduce((max, player) => Math.max(max, player.score), -Infinity);
  const tied = ordered.filter((player) => player.score === topScore);
  if (tied.length === 1) {
    return tied[0].playerId;
  }
  if (state.winnerPlayerId && tied.some((player) => player.playerId === state.winnerPlayerId)) {
    return state.winnerPlayerId;
  }
  tied.sort((a, b) => a.handCount - b.handCount);
  return tied[0]?.playerId ?? null;
}

function rotatePlayerOrder(playerIds: string[], startIndex: number): string[] {
  if (playerIds.length === 0) {
    return [];
  }
  const normalized = ((startIndex % playerIds.length) + playerIds.length) % playerIds.length;
  return [...playerIds.slice(normalized), ...playerIds.slice(0, normalized)];
}

function estimateBidScore(hand: CoreCard[]): number {
  let score = 0;
  const combo510k = build510KCandidates(hand, true).length + build510KCandidates(hand, false).length;
  const byRank = groupByRank(hand);
  const hasBomb = [...byRank.values()].some((cards) => cards.length >= 4);
  const hasJokerBomb = byRank.has("BJ") && byRank.has("RJ");
  const highCards = hand.filter((card) => card.rank === "2" || card.rank === "A" || card.rank === "BJ" || card.rank === "RJ").length;
  const triples = [...byRank.values()].filter((cards) => cards.length >= 3).length;

  if (hasJokerBomb) score += 2;
  if (hasBomb) score += 1;
  if (combo510k > 0) score += 1;
  if (highCards >= 4) score += 1;
  if (triples >= 2) score += 1;

  return Math.max(0, Math.min(3, score));
}
