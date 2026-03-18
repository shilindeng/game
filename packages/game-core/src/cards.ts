import type { Card, CardRank, GameRuleSet, Suit } from "./types";

const SUITS: Suit[] = ["spades", "hearts", "clubs", "diamonds"];
const RANKS_NO_JOKER: CardRank[] = ["3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A", "2"];
const RANK_VALUE: Record<CardRank, number> = {
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  "10": 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
  "2": 15,
  RJ: 16,
  BJ: 17
};

export const getRankValue = (rank: CardRank): number => RANK_VALUE[rank];

export const sortCardsByRank = (cards: Card[]): Card[] =>
  [...cards].sort((a, b) => getRankValue(a.rank) - getRankValue(b.rank));

export const createDeck = (ruleSet: GameRuleSet): Card[] => {
  const deck: Card[] = [];
  for (let deckIndex = 0; deckIndex < ruleSet.deckCount; deckIndex += 1) {
    for (const suit of SUITS) {
      for (const rank of RANKS_NO_JOKER) {
        deck.push({
          id: `${deckIndex}-${suit}-${rank}`,
          suit,
          rank
        });
      }
    }
    if (ruleSet.includeJokers) {
      deck.push({ id: `${deckIndex}-joker-BJ`, suit: "joker", rank: "BJ" });
      deck.push({ id: `${deckIndex}-joker-RJ`, suit: "joker", rank: "RJ" });
    }
  }
  return deck;
};

const hashStringSeed = (seed: string): number => {
  let value = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    value ^= seed.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
};

export const createRng = (seed?: number | string): (() => number) => {
  if (seed === undefined) {
    return Math.random;
  }
  const numericSeed = typeof seed === "number" ? seed >>> 0 : hashStringSeed(seed);
  let state = numericSeed || 0x9e3779b9;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const shuffleCards = (cards: Card[], seed?: number | string): Card[] => {
  const nextRandom = createRng(seed);
  const shuffled = [...cards];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRandom() * (i + 1));
    const temp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = temp;
  }
  return shuffled;
};

export const dealLandlordRound = (
  deck: Card[],
  playerIds: string[],
  ruleSet: GameRuleSet
): { hands: Record<string, Card[]>; kittyCards: Card[] } => {
  const hands: Record<string, Card[]> = Object.fromEntries(playerIds.map((id) => [id, []]));
  const { handSize, kittySize } = ruleSet.dealing;
  const totalNeeded = handSize * playerIds.length + kittySize;
  if (deck.length < totalNeeded) {
    throw new Error("Not enough cards in deck for dealing.");
  }

  let cursor = 0;
  for (let i = 0; i < handSize; i += 1) {
    for (const playerId of playerIds) {
      hands[playerId].push(deck[cursor]);
      cursor += 1;
    }
  }

  const kittyCards = deck.slice(cursor, cursor + kittySize);
  for (const playerId of playerIds) {
    hands[playerId] = sortCardsByRank(hands[playerId]);
  }
  return { hands, kittyCards };
};

export const scoreCards = (cards: Card[], ruleSet: GameRuleSet): number => {
  const scoreMap = new Map(ruleSet.scoring.scoreCards.map((entry) => [entry.rank, entry.points]));
  return cards.reduce((sum, card) => sum + (scoreMap.get(card.rank as "5" | "10" | "K") ?? 0), 0);
};

export const nextPlayerId = (playerOrder: string[], currentPlayerId: string): string => {
  const index = playerOrder.indexOf(currentPlayerId);
  if (index < 0) {
    throw new Error(`Unknown player id: ${currentPlayerId}`);
  }
  return playerOrder[(index + 1) % playerOrder.length];
};

export const takeCardsByIds = (hand: Card[], cardIds: string[]): { selected: Card[]; rest: Card[] } => {
  const wanted = new Set(cardIds);
  const selected: Card[] = [];
  const rest: Card[] = [];
  for (const card of hand) {
    if (wanted.has(card.id)) {
      selected.push(card);
      wanted.delete(card.id);
    } else {
      rest.push(card);
    }
  }
  if (wanted.size > 0) {
    throw new Error("Some cards were not found in hand.");
  }
  return { selected, rest };
};
