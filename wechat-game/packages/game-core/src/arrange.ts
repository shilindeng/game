import { getRankValue } from "./cards";
import type { Card, CardRank, GameRuleSet, Suit } from "./types";

type NonJokerSuit = Suit;

function suitStrength(suit: Card["suit"], ruleSet: GameRuleSet): number {
  if (suit === "joker") {
    return 99;
  }
  const index = ruleSet.combos.suited510KSuitOrder.indexOf(suit as NonJokerSuit);
  if (index < 0) {
    return 0;
  }
  // Higher strength should come first.
  return ruleSet.combos.suited510KSuitOrder.length - index;
}

function takeFirst(
  remaining: Card[],
  predicate: (card: Card) => boolean
): Card | null {
  const index = remaining.findIndex(predicate);
  if (index < 0) {
    return null;
  }
  const [card] = remaining.splice(index, 1);
  return card ?? null;
}

function takeRankSuit(
  remaining: Card[],
  rank: CardRank,
  suit: Card["suit"]
): Card | null {
  return takeFirst(remaining, (card) => card.rank === rank && card.suit === suit);
}

function takeHighestSuitOfRank(
  remaining: Card[],
  rank: CardRank,
  ruleSet: GameRuleSet
): Card | null {
  for (const suit of ruleSet.combos.suited510KSuitOrder) {
    const taken = takeRankSuit(remaining, rank, suit);
    if (taken) {
      return taken;
    }
  }
  return null;
}

function takeJokerOfRank(remaining: Card[], rank: "BJ" | "RJ"): Card | null {
  return takeRankSuit(remaining, rank, "joker");
}

export function arrangeHandForDisplay(hand: Card[], ruleSet: GameRuleSet): Card[] {
  const remaining = [...hand];
  const arranged: Card[] = [];

  // 1) Suited 510K: extract as many as possible in suit strength order.
  for (const suit of ruleSet.combos.suited510KSuitOrder) {
    while (true) {
      const king = takeRankSuit(remaining, "K", suit);
      const ten = takeRankSuit(remaining, "10", suit);
      const five = takeRankSuit(remaining, "5", suit);
      if (!king || !ten || !five) {
        // Put back any partially taken cards (preserve multiset).
        if (king) remaining.push(king);
        if (ten) remaining.push(ten);
        if (five) remaining.push(five);
        break;
      }
      arranged.push(king, ten, five);
    }
  }

  // 2) Unsuited 510K: extract as many as possible (K,10,5) from remaining.
  while (true) {
    const king = takeHighestSuitOfRank(remaining, "K", ruleSet);
    const ten = takeHighestSuitOfRank(remaining, "10", ruleSet);
    const five = takeHighestSuitOfRank(remaining, "5", ruleSet);
    if (!king || !ten || !five) {
      if (king) remaining.push(king);
      if (ten) remaining.push(ten);
      if (five) remaining.push(five);
      break;
    }
    arranged.push(king, ten, five);
  }

  // 3) Joker bomb: RJ + BJ.
  while (true) {
    const rj = takeJokerOfRank(remaining, "RJ");
    const bj = takeJokerOfRank(remaining, "BJ");
    if (!rj || !bj) {
      if (rj) remaining.push(rj);
      if (bj) remaining.push(bj);
      break;
    }
    arranged.push(rj, bj);
  }

  // 4) Remaining cards: sort by rank desc, suit desc, id asc for stability.
  remaining.sort((a, b) => {
    const rankDelta = getRankValue(b.rank) - getRankValue(a.rank);
    if (rankDelta !== 0) {
      return rankDelta;
    }
    const suitDelta = suitStrength(b.suit, ruleSet) - suitStrength(a.suit, ruleSet);
    if (suitDelta !== 0) {
      return suitDelta;
    }
    return a.id.localeCompare(b.id);
  });

  return [...arranged, ...remaining];
}

