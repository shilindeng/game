export type GameCardSuit = "spades" | "hearts" | "clubs" | "diamonds" | "joker";
export type GameCardRank = "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "J" | "Q" | "K" | "A" | "2" | "BJ" | "RJ";
export interface GameCard {
    id: string;
    suit: GameCardSuit;
    rank: GameCardRank;
}
export type RulePresetId = "three-player-landlord-510k" | (string & {});
export type RoomPhase = "waiting" | "dealing" | "playing" | "round_settlement" | "match_settlement";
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
export interface RoomSnapshot {
    roomId: string;
    phase: RoomPhase;
    rulePresetId: RulePresetId;
    players: PlayerPublicView[];
    landlordPlayerId?: string;
    trick: TrickPublicState;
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
export interface RequestHintPayload {
    roomId: string;
    maxCandidates?: number;
}
export interface ReconnectRestorePayload {
    roomId: string;
    playerId: string;
    reconnectToken: string;
}
export interface ActionAck extends AckBase {
    roomId?: string;
    actionId?: string;
    snapshot?: RoomSnapshot;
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
    reason: "player_joined" | "player_left" | "ready_changed" | "play_cards" | "pass_turn" | "server_push" | "reconnect_restore";
    serverTime: number;
}
export interface ActionRejectedEvent {
    roomId: string;
    action: "play_cards" | "pass_turn";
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
    reconnect_restore: (event: ReconnectRestoreEvent) => void;
}
export interface ClientToServerEvents {
    join_room: (payload: JoinRoomPayload, ack?: AckFn<JoinRoomAck>) => void;
    play_cards: (payload: PlayCardsPayload, ack?: AckFn<ActionAck>) => void;
    pass_turn: (payload: PassTurnPayload, ack?: AckFn<ActionAck>) => void;
    request_hint: (payload: RequestHintPayload, ack?: AckFn<HintAck>) => void;
    reconnect_restore: (payload: ReconnectRestorePayload, ack?: AckFn<ReconnectRestoreAck>) => void;
}
export interface InterServerEvents {
    ping: () => void;
}
