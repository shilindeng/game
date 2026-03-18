export type GameCardSuit = "spades" | "hearts" | "clubs" | "diamonds" | "joker";

export type GameCardRank =
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "10"
  | "J"
  | "Q"
  | "K"
  | "A"
  | "2"
  | "BJ"
  | "RJ";

export interface GameCard {
  id: string;
  suit: GameCardSuit;
  rank: GameCardRank;
}

export type RulePresetId = "three-player-landlord-510k" | (string & {});

export type RoomPhase =
  | "waiting"
  | "dealing"
  | "bidding"
  | "playing"
  | "round_settlement"
  | "match_settlement";

export type SeatIndex = 0 | 1 | 2;

export interface PlayerPublicView {
  playerId: string;
  nickname: string;
  seat: SeatIndex;
  score: number;
  handCount: number;
  isReady: boolean;
  isOnline: boolean;
  isTrustee: boolean;
  avatarKey?: string;
}

export interface TrickPublicState {
  trickIndex: number;
  currentTurnPlayerId?: string;
  trickLeaderPlayerId?: string;
  lastPlay?: {
    playerId: string;
    cards: GameCard[];
    comboType: string;
    comboKey?: string;
    playedAt: number;
  };
  passStreak: number;
}

export interface TablePlayPublicView {
  id: string;
  playerId: string;
  cards: GameCard[];
  comboType: string;
  playedAt: number;
  trickIndex: number;
}

export interface TablePublicState {
  trickIndex: number;
  currentCards: GameCard[];
  currentComboType?: string;
  currentTurnPlayerId?: string;
  trickLeaderPlayerId?: string;
  recentPlays: TablePlayPublicView[];
  lastCollectedByPlayerId?: string;
  lastCollectedScore?: number;
  lastCollectedCards?: GameCard[];
}

export interface ScorePilePublicView {
  playerId: string;
  score: number;
  scoreCards: GameCard[];
  recentScoreCards: GameCard[];
}

export interface SettlementPlayerPublicView {
  playerId: string;
  nickname: string;
  score: number;
  handCount: number;
  capturedScoreCards: GameCard[];
}

export interface SettlementPublicView {
  winnerPlayerId?: string;
  players: SettlementPlayerPublicView[];
  canReplay: boolean;
}

export interface BidHistoryPublicView {
  playerId: string;
  bid: number;
  actedAt: number;
}

export interface BiddingPublicView {
  currentBidPlayerId?: string;
  highestBid: number;
  highestBidPlayerId?: string;
  availableBids: number[];
  history: BidHistoryPublicView[];
  deadlineAt?: number;
}

export interface MatchPlayerPublicView {
  playerId: string;
  nickname: string;
  totalScore: number;
  roundWins: number;
  landlordWins: number;
}

export interface MatchPublicView {
  currentRound: number;
  maxRounds: number;
  targetRoundWins: number;
  isMatchPoint: boolean;
  players: MatchPlayerPublicView[];
}

export interface RoomSnapshot {
  roomId: string;
  phase: RoomPhase;
  rulePresetId: RulePresetId;
  players: PlayerPublicView[];
  landlordPlayerId?: string;
  trick: TrickPublicState;
  table: TablePublicState;
  scorePiles: ScorePilePublicView[];
  settlement?: SettlementPublicView;
  bidding?: BiddingPublicView;
  match?: MatchPublicView;
  actionDeadlineAt?: number;
  bottomCards?: GameCard[];
  myHand?: GameCard[];
  updatedAt: number;
}

export interface AckBase {
  ok: boolean;
  code?: string;
  message?: string;
}

export type AckFn<T> = (response: T) => void;

export interface JoinRoomPayload {
  roomId?: string;
  playerId?: string;
  nickname?: string;
  reconnectToken?: string;
  sessionToken?: string;
  autoFillBots?: boolean;
  preferredSeat?: SeatIndex;
}

export interface JoinRoomAck extends AckBase {
  roomId?: string;
  playerId?: string;
  reconnectToken?: string;
  snapshot?: RoomSnapshot;
}

export interface PlayCardsPayload {
  roomId: string;
  cards: GameCard[];
  comboHint?: string;
  clientActionId?: string;
}

export interface PassTurnPayload {
  roomId: string;
  reason?: "voluntary" | "no_valid_cards";
  clientActionId?: string;
}

export interface BidLandlordPayload {
  roomId: string;
  bid: number;
  clientActionId?: string;
}

export interface RequestHintPayload {
  roomId: string;
  maxCandidates?: number;
}

export interface ReconnectRestorePayload {
  roomId: string;
  playerId: string;
  reconnectToken: string;
  sessionToken?: string;
}

export interface RequestReplayPayload {
  roomId: string;
  clientActionId?: string;
}

export interface QuickVoicePayload {
  roomId: string;
  voiceKey: string;
  text: string;
  playedAt: number;
  playerId: string;
  clientActionId?: string;
}

export interface ActionAck extends AckBase {
  roomId?: string;
  actionId?: string;
  snapshot?: RoomSnapshot;
}

export interface ReplayAck extends AckBase {
  roomId?: string;
  snapshot?: RoomSnapshot;
}

export interface QuickVoiceAck extends AckBase {
  roomId?: string;
  retryAfterMs?: number;
}

export interface QuickVoiceEvent {
  roomId: string;
  playerId: string;
  voiceKey: string;
  text: string;
  playedAt: number;
  serverTime: number;
}

export interface HintCandidate {
  cards: GameCard[];
  comboType: string;
  score?: number;
  reason?: string;
}

export interface HintAck extends AckBase {
  roomId?: string;
  candidates?: HintCandidate[];
}

export interface ReconnectRestoreAck extends AckBase {
  roomId?: string;
  snapshot?: RoomSnapshot;
}

export interface RoomSnapshotEvent {
  roomId: string;
  snapshot: RoomSnapshot;
  reason:
    | "player_joined"
    | "player_left"
    | "ready_changed"
    | "bid_landlord"
    | "play_cards"
    | "pass_turn"
    | "request_replay"
    | "server_push"
    | "reconnect_restore";
  serverTime: number;
}

export interface ActionRejectedEvent {
  roomId: string;
  action: "play_cards" | "pass_turn" | "bid_landlord" | "quick_voice";
  code: string;
  message: string;
  actionId?: string;
  serverTime: number;
}

export interface HintResponseEvent {
  roomId: string;
  candidates: HintCandidate[];
  serverTime: number;
}

export interface ReconnectRestoreEvent {
  roomId: string;
  snapshot: RoomSnapshot;
  serverTime: number;
}

export interface ServerToClientEvents {
  room_snapshot: (event: RoomSnapshotEvent) => void;
  action_rejected: (event: ActionRejectedEvent) => void;
  hint_response: (event: HintResponseEvent) => void;
  quick_voice: (event: QuickVoiceEvent) => void;
  reconnect_restore: (event: ReconnectRestoreEvent) => void;
}

export interface ClientToServerEvents {
  join_room: (payload: JoinRoomPayload, ack?: AckFn<JoinRoomAck>) => void;
  bid_landlord: (payload: BidLandlordPayload, ack?: AckFn<ActionAck>) => void;
  play_cards: (payload: PlayCardsPayload, ack?: AckFn<ActionAck>) => void;
  pass_turn: (payload: PassTurnPayload, ack?: AckFn<ActionAck>) => void;
  request_hint: (payload: RequestHintPayload, ack?: AckFn<HintAck>) => void;
  request_replay: (payload: RequestReplayPayload, ack?: AckFn<ReplayAck>) => void;
  quick_voice: (payload: QuickVoicePayload, ack?: AckFn<QuickVoiceAck>) => void;
  reconnect_restore: (
    payload: ReconnectRestorePayload,
    ack?: AckFn<ReconnectRestoreAck>
  ) => void;
}

export interface InterServerEvents {
  ping: () => void;
}
