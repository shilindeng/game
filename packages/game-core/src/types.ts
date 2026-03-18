export type Suit = "spades" | "hearts" | "clubs" | "diamonds";
export type CardSuit = Suit | "joker";

export type CardRank =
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

export type ComboType =
  | "single"
  | "pair"
  | "triple"
  | "triple_with_single"
  | "triple_with_pair"
  | "airplane"
  | "airplane_with_singles"
  | "airplane_with_pairs"
  | "four_with_two_singles"
  | "four_with_two_pairs"
  | "straight"
  | "consecutive_pairs"
  | "bomb"
  | "joker_bomb"
  | "suited_510k"
  | "unsuited_510k";

export interface Card {
  id: string;
  suit: CardSuit;
  rank: CardRank;
}

export interface Combo {
  type: ComboType;
  cards: Card[];
  mainRankValue: number;
  length: number;
  suit: Suit | null;
}

export interface ScoreRule {
  rank: "5" | "10" | "K";
  points: number;
}

export interface GameRuleSet {
  id: string;
  name: string;
  playerCount: number;
  deckCount: number;
  includeJokers: boolean;
  dealing: {
    handSize: number;
    kittySize: number;
  };
  scoring: {
    scoreCards: ScoreRule[];
  };
  combos: {
    straightMinLength: number;
    allow510K: boolean;
    suited510KBeatsUnsuited: boolean;
    suited510KSuitOrder: Suit[];
    bombHierarchy: ComboType[];
  };
}

export interface PlayerState {
  id: string;
  hand: Card[];
  capturedCards: Card[];
  score: number;
}

export interface TrickPlay {
  playerId: string;
  kind: "play" | "pass";
  cards: Card[];
  combo: Combo | null;
}

export interface TrickState {
  leadCombo: Combo | null;
  leaderPlayerId: string | null;
  passStreak: number;
  tableCards: Card[];
  plays: TrickPlay[];
}

export interface TrickSnapshot {
  winnerPlayerId: string;
  cards: Card[];
  gainedScore: number;
  plays: TrickPlay[];
}

export type Phase = "not_started" | "awaiting_first_player" | "playing" | "finished";

export interface EngineState {
  phase: Phase;
  ruleSet: GameRuleSet;
  playerOrder: string[];
  players: Record<string, PlayerState>;
  kittyCards: Card[];
  currentTurnPlayerId: string | null;
  firstPlayerId: string | null;
  landlordPlayerId: string | null;
  trick: TrickState;
  trickHistory: TrickSnapshot[];
  winnerPlayerId: string | null;
  lastError: string | null;
  seed: number | string | null;
}

export type EngineAction =
  | {
      type: "start_round";
      playerIds: string[];
      seed?: number | string;
    }
  | {
      type: "set_first_player";
      playerId: string;
      takeKitty?: boolean;
    }
  | {
      type: "play_cards";
      playerId: string;
      cardIds: string[];
    }
  | {
      type: "pass_turn";
      playerId: string;
    }
  | {
      type: "collect_trick";
      winnerId?: string;
    };
