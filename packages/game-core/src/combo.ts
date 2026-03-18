import { getRankValue, sortCardsByRank } from "./cards";
import type { Card, Combo, ComboType, GameRuleSet, Suit } from "./types";

const isJoker = (card: Card): boolean => card.rank === "BJ" || card.rank === "RJ";
const isForbiddenSerialRank = (rank: Card["rank"]): boolean => rank === "2" || rank === "BJ" || rank === "RJ";

const groupByRank = (cards: Card[]): Map<Card["rank"], Card[]> => {
  const map = new Map<Card["rank"], Card[]>();
  for (const card of cards) {
    const group = map.get(card.rank) ?? [];
    group.push(card);
    map.set(card.rank, group);
  }
  return map;
};

const isStraight = (cards: Card[], ruleSet: GameRuleSet): boolean => {
  if (cards.length < ruleSet.combos.straightMinLength) {
    return false;
  }
  if (cards.some((card) => isJoker(card) || card.rank === "2")) {
    return false;
  }
  const values = sortCardsByRank(cards).map((card) => getRankValue(card.rank));
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] !== values[i - 1] + 1) {
      return false;
    }
  }
  return new Set(values).size === values.length;
};

const detectTripleWithPair = (cards: Card[]): Combo | null => {
  if (cards.length !== 5) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  if (byRank.size !== 2) {
    return null;
  }

  let tripleRank: Card["rank"] | null = null;
  let pairRank: Card["rank"] | null = null;

  for (const [rank, group] of byRank.entries()) {
    if (group.length === 3) {
      tripleRank = rank;
    } else if (group.length === 2) {
      pairRank = rank;
    } else {
      return null;
    }
  }

  if (!tripleRank || !pairRank) {
    return null;
  }

  const tripleCards = [...(byRank.get(tripleRank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const pairCards = [...(byRank.get(pairRank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));

  return {
    type: "triple_with_pair",
    cards: [...tripleCards, ...pairCards],
    mainRankValue: getRankValue(tripleRank),
    length: 5,
    suit: null
  };
};

const detectTripleWithSingle = (cards: Card[]): Combo | null => {
  if (cards.length !== 4) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  if (byRank.size !== 2) {
    return null;
  }

  let tripleRank: Card["rank"] | null = null;
  let singleRank: Card["rank"] | null = null;

  for (const [rank, group] of byRank.entries()) {
    if (group.length === 3) {
      tripleRank = rank;
    } else if (group.length === 1) {
      singleRank = rank;
    } else {
      return null;
    }
  }

  if (!tripleRank || !singleRank) {
    return null;
  }

  const tripleCards = [...(byRank.get(tripleRank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const singleCards = [...(byRank.get(singleRank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));

  return {
    type: "triple_with_single",
    cards: [...tripleCards, ...singleCards],
    mainRankValue: getRankValue(tripleRank),
    length: 4,
    suit: null
  };
};

const detectAirplane = (cards: Card[]): Combo | null => {
  if (cards.length < 6 || cards.length % 3 !== 0) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  const planeLength = cards.length / 3;
  if (byRank.size !== planeLength) {
    return null;
  }

  const tripleRanks: Card["rank"][] = [];
  for (const [rank, group] of byRank.entries()) {
    if (group.length !== 3 || isForbiddenSerialRank(rank)) {
      return null;
    }
    tripleRanks.push(rank);
  }

  tripleRanks.sort((a, b) => getRankValue(a) - getRankValue(b));
  for (let i = 1; i < tripleRanks.length; i += 1) {
    if (getRankValue(tripleRanks[i]) !== getRankValue(tripleRanks[i - 1]) + 1) {
      return null;
    }
  }

  const comboCards: Card[] = [];
  for (const rank of tripleRanks) {
    const group = [...(byRank.get(rank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    comboCards.push(...group);
  }

  return {
    type: "airplane",
    cards: comboCards,
    mainRankValue: getRankValue(tripleRanks[tripleRanks.length - 1]),
    length: cards.length,
    suit: null
  };
};

const detectAirplaneWithSingles = (cards: Card[]): Combo | null => {
  if (cards.length < 8 || cards.length % 4 !== 0) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  const sequenceLength = cards.length / 4;
  const candidateRanks = [...byRank.entries()]
    .filter(([rank, group]) => group.length === 3 && !isForbiddenSerialRank(rank))
    .map(([rank]) => rank)
    .sort((a, b) => getRankValue(a) - getRankValue(b));

  if (candidateRanks.length < sequenceLength) {
    return null;
  }

  const comboCardsByRank = (ranks: Card["rank"][]): Card[] => {
    const tripleCards: Card[] = [];
    const attachedSingles: Card[] = [];
    const tripleRankSet = new Set(ranks);

    for (const rank of ranks) {
      const group = [...(byRank.get(rank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
      tripleCards.push(...group);
    }

    for (const [rank, group] of byRank.entries()) {
      if (tripleRankSet.has(rank)) {
        continue;
      }
      attachedSingles.push(...group);
    }

    attachedSingles.sort((a, b) => getRankValue(a.rank) - getRankValue(b.rank) || a.id.localeCompare(b.id));
    return [...tripleCards, ...attachedSingles];
  };

  for (let start = 0; start <= candidateRanks.length - sequenceLength; start += 1) {
    const sequence = candidateRanks.slice(start, start + sequenceLength);
    let isConsecutive = true;
    for (let i = 1; i < sequence.length; i += 1) {
      if (getRankValue(sequence[i]) !== getRankValue(sequence[i - 1]) + 1) {
        isConsecutive = false;
        break;
      }
    }
    if (!isConsecutive) {
      continue;
    }

    const sequenceSet = new Set(sequence);
    let singlesCount = 0;
    for (const [rank, group] of byRank.entries()) {
      if (!sequenceSet.has(rank)) {
        singlesCount += group.length;
      }
    }
    if (singlesCount !== sequenceLength) {
      continue;
    }

    return {
      type: "airplane_with_singles",
      cards: comboCardsByRank(sequence),
      mainRankValue: getRankValue(sequence[sequence.length - 1]),
      length: cards.length,
      suit: null
    };
  }

  return null;
};

const detectAirplaneWithPairs = (cards: Card[]): Combo | null => {
  if (cards.length < 10 || cards.length % 5 !== 0) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  const sequenceLength = cards.length / 5;
  const candidateRanks = [...byRank.entries()]
    .filter(([rank, group]) => group.length === 3 && !isForbiddenSerialRank(rank))
    .map(([rank]) => rank)
    .sort((a, b) => getRankValue(a) - getRankValue(b));

  if (candidateRanks.length < sequenceLength) {
    return null;
  }

  const comboCardsByRank = (ranks: Card["rank"][]): Card[] => {
    const tripleCards: Card[] = [];
    const attachedPairCards: Card[] = [];
    const tripleRankSet = new Set(ranks);

    for (const rank of ranks) {
      const group = [...(byRank.get(rank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
      tripleCards.push(...group);
    }

    const attachedPairGroups = [...byRank.entries()]
      .filter(([rank]) => !tripleRankSet.has(rank))
      .sort(([rankA], [rankB]) => getRankValue(rankA) - getRankValue(rankB));

    for (const [, group] of attachedPairGroups) {
      attachedPairCards.push(...[...group].sort((a, b) => a.id.localeCompare(b.id)));
    }

    return [...tripleCards, ...attachedPairCards];
  };

  for (let start = 0; start <= candidateRanks.length - sequenceLength; start += 1) {
    const sequence = candidateRanks.slice(start, start + sequenceLength);
    let isConsecutive = true;
    for (let i = 1; i < sequence.length; i += 1) {
      if (getRankValue(sequence[i]) !== getRankValue(sequence[i - 1]) + 1) {
        isConsecutive = false;
        break;
      }
    }
    if (!isConsecutive) {
      continue;
    }

    const sequenceSet = new Set(sequence);
    let pairCount = 0;
    let hasOnlyPairs = true;
    for (const [rank, group] of byRank.entries()) {
      if (sequenceSet.has(rank)) {
        continue;
      }
      if (group.length !== 2) {
        hasOnlyPairs = false;
        break;
      }
      pairCount += 1;
    }
    if (!hasOnlyPairs || pairCount !== sequenceLength) {
      continue;
    }

    return {
      type: "airplane_with_pairs",
      cards: comboCardsByRank(sequence),
      mainRankValue: getRankValue(sequence[sequence.length - 1]),
      length: cards.length,
      suit: null
    };
  }

  return null;
};

const detectFourWithTwoSingles = (cards: Card[]): Combo | null => {
  if (cards.length !== 6) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  if (byRank.size < 2 || byRank.size > 3) {
    return null;
  }

  let fourRank: Card["rank"] | null = null;
  for (const [rank, group] of byRank.entries()) {
    if (group.length === 4) {
      fourRank = rank;
      break;
    }
  }
  if (!fourRank) {
    return null;
  }

  const fourCards = [...(byRank.get(fourRank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const attachedSingles = sorted
    .filter((card) => card.rank !== fourRank)
    .sort((a, b) => getRankValue(a.rank) - getRankValue(b.rank) || a.id.localeCompare(b.id));

  if (attachedSingles.length !== 2) {
    return null;
  }

  return {
    type: "four_with_two_singles",
    cards: [...fourCards, ...attachedSingles],
    mainRankValue: getRankValue(fourRank),
    length: 6,
    suit: null
  };
};

const detectFourWithTwoPairs = (cards: Card[]): Combo | null => {
  if (cards.length !== 8) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  if (byRank.size !== 3) {
    return null;
  }

  let fourRank: Card["rank"] | null = null;
  for (const [rank, group] of byRank.entries()) {
    if (group.length === 4) {
      fourRank = rank;
      break;
    }
  }
  if (!fourRank) {
    return null;
  }

  const attachedPairGroups = [...byRank.entries()].filter(([rank]) => rank !== fourRank);
  if (attachedPairGroups.length !== 2 || attachedPairGroups.some(([, group]) => group.length !== 2)) {
    return null;
  }

  const fourCards = [...(byRank.get(fourRank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const attachedPairs = attachedPairGroups
    .sort(([rankA], [rankB]) => getRankValue(rankA) - getRankValue(rankB))
    .flatMap(([, group]) => [...group].sort((a, b) => a.id.localeCompare(b.id)));

  return {
    type: "four_with_two_pairs",
    cards: [...fourCards, ...attachedPairs],
    mainRankValue: getRankValue(fourRank),
    length: 8,
    suit: null
  };
};

const detectConsecutivePairs = (cards: Card[], ruleSet: GameRuleSet): Combo | null => {
  if (cards.length < 6 || cards.length % 2 !== 0) {
    return null;
  }
  if (cards.some((card) => isJoker(card) || card.rank === "2")) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const byRank = groupByRank(sorted);
  if (byRank.size !== cards.length / 2) {
    return null;
  }
  for (const group of byRank.values()) {
    if (group.length !== 2) {
      return null;
    }
  }

  const ranks = [...byRank.keys()].sort((a, b) => getRankValue(a) - getRankValue(b));
  for (let i = 1; i < ranks.length; i += 1) {
    if (getRankValue(ranks[i]) !== getRankValue(ranks[i - 1]) + 1) {
      return null;
    }
  }

  const comboCards: Card[] = [];
  for (const rank of ranks) {
    const group = [...(byRank.get(rank) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    comboCards.push(...group);
  }

  const topRank = ranks[ranks.length - 1];
  return {
    type: "consecutive_pairs",
    cards: comboCards,
    mainRankValue: getRankValue(topRank),
    length: cards.length,
    suit: null
  };
};

const detect510K = (cards: Card[], ruleSet: GameRuleSet): Combo | null => {
  if (!ruleSet.combos.allow510K || cards.length !== 3) {
    return null;
  }
  const rankSet = new Set(cards.map((card) => card.rank));
  if (!rankSet.has("5") || !rankSet.has("10") || !rankSet.has("K") || rankSet.size !== 3) {
    return null;
  }
  if (cards.some((card) => card.suit === "joker")) {
    return null;
  }
  const suitSet = new Set(cards.map((card) => card.suit));
  if (suitSet.size === 1) {
    const suit = cards[0].suit as Suit;
    return {
      type: "suited_510k",
      cards: sortCardsByRank(cards),
      mainRankValue: 510,
      length: 3,
      suit
    };
  }
  return {
    type: "unsuited_510k",
    cards: sortCardsByRank(cards),
    mainRankValue: 510,
    length: 3,
    suit: null
  };
};

export const detectCombo = (cards: Card[], ruleSet: GameRuleSet): Combo | null => {
  if (cards.length === 0) {
    return null;
  }

  const sorted = sortCardsByRank(cards);
  const ranks = sorted.map((card) => card.rank);
  const uniqueRanks = new Set(ranks);

  if (cards.length === 1) {
    return {
      type: "single",
      cards: sorted,
      mainRankValue: getRankValue(sorted[0].rank),
      length: 1,
      suit: sorted[0].suit === "joker" ? null : sorted[0].suit
    };
  }

  if (cards.length === 2) {
    const rankSet = new Set(ranks);
    if (rankSet.has("BJ") && rankSet.has("RJ")) {
      return {
        type: "joker_bomb",
        cards: sorted,
        mainRankValue: 1000,
        length: 2,
        suit: null
      };
    }
    if (uniqueRanks.size === 1) {
      return {
        type: "pair",
        cards: sorted,
        mainRankValue: getRankValue(sorted[0].rank),
        length: 2,
        suit: sorted[0].suit === "joker" ? null : sorted[0].suit
      };
    }
    return null;
  }

  const combo510k = detect510K(cards, ruleSet);
  if (combo510k) {
    return combo510k;
  }

  const tripleWithPair = detectTripleWithPair(cards);
  if (tripleWithPair) {
    return tripleWithPair;
  }

  const tripleWithSingle = detectTripleWithSingle(cards);
  if (tripleWithSingle) {
    return tripleWithSingle;
  }

  if (cards.length === 3 && uniqueRanks.size === 1) {
    return {
      type: "triple",
      cards: sorted,
      mainRankValue: getRankValue(sorted[0].rank),
      length: 3,
      suit: sorted[0].suit === "joker" ? null : sorted[0].suit
    };
  }

  if (cards.length === 4 && uniqueRanks.size === 1) {
    return {
      type: "bomb",
      cards: sorted,
      mainRankValue: getRankValue(sorted[0].rank),
      length: 4,
      suit: sorted[0].suit === "joker" ? null : sorted[0].suit
    };
  }

  const airplane = detectAirplane(cards);
  if (airplane) {
    return airplane;
  }

  const airplaneWithSingles = detectAirplaneWithSingles(cards);
  if (airplaneWithSingles) {
    return airplaneWithSingles;
  }

  const airplaneWithPairs = detectAirplaneWithPairs(cards);
  if (airplaneWithPairs) {
    return airplaneWithPairs;
  }

  const fourWithTwoSingles = detectFourWithTwoSingles(cards);
  if (fourWithTwoSingles) {
    return fourWithTwoSingles;
  }

  const fourWithTwoPairs = detectFourWithTwoPairs(cards);
  if (fourWithTwoPairs) {
    return fourWithTwoPairs;
  }

  const consecutivePairs = detectConsecutivePairs(cards, ruleSet);
  if (consecutivePairs) {
    return consecutivePairs;
  }

  if (isStraight(cards, ruleSet)) {
    const top = sorted[sorted.length - 1];
    return {
      type: "straight",
      cards: sorted,
      mainRankValue: getRankValue(top.rank),
      length: sorted.length,
      suit: null
    };
  }

  return null;
};

const getBombTier = (combo: Combo, ruleSet: GameRuleSet): number | null => {
  const tierIndex = ruleSet.combos.bombHierarchy.indexOf(combo.type);
  return tierIndex >= 0 ? tierIndex : null;
};

const compareSameType = (a: Combo, b: Combo, ruleSet: GameRuleSet): number | null => {
  if (a.type !== b.type) {
    return null;
  }
  if (a.type === "straight") {
    if (a.length !== b.length) {
      return null;
    }
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "consecutive_pairs") {
    if (a.length !== b.length) {
      return null;
    }
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "airplane") {
    if (a.length !== b.length) {
      return null;
    }
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "airplane_with_singles") {
    if (a.length !== b.length) {
      return null;
    }
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "airplane_with_pairs") {
    if (a.length !== b.length) {
      return null;
    }
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "triple_with_single") {
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "triple_with_pair") {
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "four_with_two_singles") {
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "four_with_two_pairs") {
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (a.type === "unsuited_510k") {
    return 0;
  }
  if (a.type === "suited_510k") {
    const order = ruleSet.combos.suited510KSuitOrder;
    const ai = order.indexOf(a.suit as Suit);
    const bi = order.indexOf(b.suit as Suit);
    if (ai < 0 || bi < 0) {
      return null;
    }
    if (ai === bi) {
      return 0;
    }
    return ai < bi ? 1 : -1;
  }
  return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
};

export const compareCombos = (a: Combo, b: Combo, ruleSet: GameRuleSet): number | null => {
  const sameTypeResult = compareSameType(a, b, ruleSet);
  if (sameTypeResult !== null) {
    return sameTypeResult;
  }

  const tierA = getBombTier(a, ruleSet);
  const tierB = getBombTier(b, ruleSet);
  if (tierA !== null && tierB !== null) {
    if (tierA !== tierB) {
      return tierA < tierB ? 1 : -1;
    }
    return a.mainRankValue === b.mainRankValue ? 0 : a.mainRankValue > b.mainRankValue ? 1 : -1;
  }
  if (tierA !== null && tierB === null) {
    return 1;
  }
  if (tierA === null && tierB !== null) {
    return -1;
  }
  return null;
};

export const canBeatLeadCombo = (candidate: Combo, lead: Combo | null, ruleSet: GameRuleSet): boolean => {
  if (!lead) {
    return true;
  }
  const result = compareCombos(candidate, lead, ruleSet);
  return result !== null && result > 0;
};

export const isBombComboType = (comboType: ComboType, ruleSet: GameRuleSet): boolean =>
  ruleSet.combos.bombHierarchy.includes(comboType);
