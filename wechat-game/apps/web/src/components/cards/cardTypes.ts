export type Suit = "spades" | "hearts" | "clubs" | "diamonds" | "joker";

export type Rank =
  | "A"
  | "2"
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
  | "SJ"
  | "BJ";

export interface GameCard {
  id: string;
  rank: Rank;
  suit: Suit;
}

export type CardSize = "sm" | "md" | "lg";

export interface ScoreRuleVisual {
  scoreRanks: ReadonlyArray<"5" | "10" | "K">;
}

export interface PlayedStackEntry {
  id: string;
  playerName: string;
  cards: GameCard[];
  isLatest?: boolean;
  seat?: "left" | "top" | "right" | "self";
  comboType?: "normal" | "510k_suited" | "510k_unsuited" | "bomb" | "joker_bomb";
}
