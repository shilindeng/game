import type { GameCard } from "../components/cards";

export type PlayerStatus = "thinking" | "playing" | "idle";

export type Seat = "left" | "right" | "self";

export type TablePlayer = {
  id: string;
  seat: Seat;
  name: string;
  avatarKey?: string;
  frameTone: "gold" | "jade" | "violet";
  totalScore: number;
  roundScore: number;
  handCount: number;
  status: PlayerStatus;
  isTrustee: boolean;
};

export type HintGroup = {
  label: string;
  cardIds: string[];
};

export type TableSeatAction = {
  id: string;
  kind: "play" | "pass";
  comboType: string;
  cards: GameCard[];
};

export type ScorePileView = {
  score: number;
  scoreCards: GameCard[];
  recentScoreCards: GameCard[];
};

export type CounterRank =
  | "BJ"
  | "SJ"
  | "2"
  | "A"
  | "K"
  | "Q"
  | "J"
  | "10"
  | "9"
  | "8"
  | "7"
  | "6"
  | "5"
  | "4"
  | "3";

export type CardCounterView = Record<CounterRank, number>;

export type SettlementPlayerView = {
  seat: Seat;
  name: string;
  score: number;
  handCount: number;
  capturedScoreCards: GameCard[];
};

export type SettlementView = {
  winnerSeat?: Seat;
  players: SettlementPlayerView[];
  canReplay: boolean;
};

export type BidHistoryView = {
  seat: Seat;
  bid: number;
  actedAt: number;
};

export type BiddingView = {
  currentBidSeat?: Seat;
  highestBid: number;
  highestBidSeat?: Seat;
  availableBids: number[];
  history: BidHistoryView[];
  deadlineAt?: number;
};

export type MatchPlayerView = {
  seat: Seat;
  name: string;
  totalScore: number;
  roundWins: number;
  landlordWins: number;
};

export type MatchView = {
  currentRound: number;
  maxRounds: number;
  targetRoundWins: number;
  isMatchPoint: boolean;
  players: MatchPlayerView[];
};

export type AssistFxKind = "turn" | "settlement" | "mock_fallback";

export type AssistFx = {
  key: string;
  kind: AssistFxKind;
  comboType: AssistFxKind;
  seat?: Seat;
  text?: string;
};

export type MatchTableViewState = {
  roomId: string;
  phase: "waiting" | "dealing" | "bidding" | "playing" | "round_settlement" | "match_settlement";
  trickNo: number;
  turnPlayerId: string;
  leadPlayerId: string;
  players: TablePlayer[];
  tablePlays: Partial<Record<Seat, TableSeatAction>>;
  scorePiles: Partial<Record<Seat, ScorePileView>>;
  cardCounter: CardCounterView;
  handCards: GameCard[];
  hintGroups: HintGroup[];
  scoreTip: string;
  statusText: string;
  actionDeadlineAt?: number;
  bidding?: BiddingView;
  match?: MatchView;
  settlement?: SettlementView;
  fx?: {
    key: string;
    kind: "play" | "pass" | "collect";
    seat: Seat;
    comboType: string;
    scoreDelta?: number;
  };
  assistFx?: AssistFx;
};

const card = (id: string, rank: GameCard["rank"], suit: GameCard["suit"]): GameCard => ({
  id,
  rank,
  suit,
});

export const initialMockState: MatchTableViewState = {
  roomId: "510K-DEMO",
  phase: "playing",
  trickNo: 12,
  turnPlayerId: "self",
  leadPlayerId: "right",
  players: [
    {
      id: "left",
      seat: "left",
      name: "熊猫女孩",
      avatarKey: "panda",
      frameTone: "violet",
      totalScore: 50,
      roundScore: 10,
      handCount: 9,
      status: "thinking",
      isTrustee: true,
    },
    {
      id: "right",
      seat: "right",
      name: "老虎人",
      avatarKey: "tiger",
      frameTone: "jade",
      totalScore: 80,
      roundScore: 20,
      handCount: 8,
      status: "playing",
      isTrustee: true,
    },
    {
      id: "self",
      seat: "self",
      name: "你",
      avatarKey: "hero",
      frameTone: "gold",
      totalScore: 95,
      roundScore: 40,
      handCount: 11,
      status: "playing",
      isTrustee: false,
    },
  ],
  tablePlays: {
    right: {
      id: "mock-right-12",
      kind: "play",
      comboType: "suited_510k",
      cards: [card("p-3", "K", "hearts"), card("p-2", "10", "hearts"), card("p-1", "5", "hearts")],
    },
  },
  scorePiles: {
    left: { score: 10, scoreCards: [card("sl-1", "10", "spades")], recentScoreCards: [] },
    right: { score: 20, scoreCards: [card("sr-1", "5", "hearts")], recentScoreCards: [] },
    self: { score: 40, scoreCards: [card("ss-1", "K", "clubs")], recentScoreCards: [card("ss-2", "10", "diamonds")] },
  },
  cardCounter: {
    BJ: 1,
    SJ: 0,
    "2": 3,
    A: 3,
    K: 1,
    Q: 3,
    J: 3,
    "10": 0,
    "9": 4,
    "8": 3,
    "7": 3,
    "6": 4,
    "5": 1,
    "4": 4,
    "3": 3,
  },
  handCards: [
    card("h-1", "3", "clubs"),
    card("h-2", "5", "spades"),
    card("h-3", "7", "diamonds"),
    card("h-4", "8", "clubs"),
    card("h-5", "10", "hearts"),
    card("h-6", "J", "spades"),
    card("h-7", "Q", "hearts"),
    card("h-8", "K", "clubs"),
    card("h-9", "A", "diamonds"),
    card("h-10", "2", "spades"),
    card("h-11", "SJ", "joker"),
  ],
  hintGroups: [
    { label: "先亮 510K，强行逼出对手资源。", cardIds: ["h-2", "h-5", "h-8"] },
    { label: "高张试探，继续把握牌权。", cardIds: ["h-10"] },
    { label: "小牌试探，保住得分牌。", cardIds: ["h-7"] },
  ],
  scoreTip: "实时服务不可用时，会自动回退到本地演示模式。",
  statusText: "轮到你出牌，当前是本地演示模式。",
  actionDeadlineAt: Date.now() + 15000,
  bidding: undefined,
  match: {
    currentRound: 1,
    maxRounds: 3,
    targetRoundWins: 2,
    isMatchPoint: false,
    players: [
      { seat: "left", name: "熊猫女孩", totalScore: 80, roundWins: 0, landlordWins: 0 },
      { seat: "right", name: "老虎人", totalScore: 120, roundWins: 1, landlordWins: 0 },
      { seat: "self", name: "你", totalScore: 160, roundWins: 1, landlordWins: 1 },
    ],
  },
  settlement: undefined,
};
