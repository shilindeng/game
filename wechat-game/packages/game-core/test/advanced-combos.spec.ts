import { describe, expect, it } from "vitest";
import { canBeatLeadCombo, compareCombos, detectCombo } from "../src/combo";
import { THREE_PLAYER_LANDLORD_510K } from "../src/rules";
import type { Card } from "../src/types";

const c = (id: string, suit: Card["suit"], rank: Card["rank"]): Card => ({ id, suit, rank });

describe("advanced combo detection", () => {
  it("detects consecutive pairs (连对)", () => {
    const cards = [
      c("a", "spades", "3"),
      c("b", "hearts", "3"),
      c("c", "spades", "4"),
      c("d", "hearts", "4"),
      c("e", "clubs", "5"),
      c("f", "diamonds", "5"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("consecutive_pairs");
    expect(combo?.length).toBe(6);
  });

  it("rejects consecutive pairs that include 2", () => {
    const cards = [
      c("a", "spades", "2"),
      c("b", "hearts", "2"),
      c("c", "spades", "3"),
      c("d", "hearts", "3"),
      c("e", "clubs", "4"),
      c("f", "diamonds", "4"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo).toBeNull();
  });

  it("rejects consecutive pairs that include jokers", () => {
    const cards = [
      c("a", "joker", "BJ"),
      c("b", "joker", "BJ"),
      c("c", "spades", "3"),
      c("d", "hearts", "3"),
      c("e", "clubs", "4"),
      c("f", "diamonds", "4"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo).toBeNull();
  });

  it("allows consecutive pairs to beat higher by top rank, and requires same length", () => {
    const leadCards = [
      c("a", "spades", "3"),
      c("b", "hearts", "3"),
      c("c", "spades", "4"),
      c("d", "hearts", "4"),
      c("e", "clubs", "5"),
      c("f", "diamonds", "5"),
    ];
    const followCards = [
      c("g", "spades", "4"),
      c("h", "hearts", "4"),
      c("i", "spades", "5"),
      c("j", "hearts", "5"),
      c("k", "clubs", "6"),
      c("l", "diamonds", "6"),
    ];

    const lead = detectCombo(leadCards, THREE_PLAYER_LANDLORD_510K);
    const follow = detectCombo(followCards, THREE_PLAYER_LANDLORD_510K);
    expect(lead?.type).toBe("consecutive_pairs");
    expect(follow?.type).toBe("consecutive_pairs");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);

    const longerLeadCards = [...leadCards, c("m", "spades", "6"), c("n", "hearts", "6")];
    const longerLead = detectCombo(longerLeadCards, THREE_PLAYER_LANDLORD_510K);
    expect(longerLead?.type).toBe("consecutive_pairs");
    expect(canBeatLeadCombo(follow!, longerLead!, THREE_PLAYER_LANDLORD_510K)).toBe(false);
  });

  it("detects triple with pair (三带对)", () => {
    const cards = [
      c("a", "spades", "7"),
      c("b", "hearts", "7"),
      c("c", "clubs", "7"),
      c("d", "spades", "4"),
      c("e", "hearts", "4"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("triple_with_pair");
    expect(combo?.length).toBe(5);
  });

  it("rejects invalid triple with pair shapes", () => {
    const cards = [
      c("a", "spades", "7"),
      c("b", "hearts", "7"),
      c("c", "clubs", "7"),
      c("d", "spades", "4"),
      c("e", "hearts", "5"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo).toBeNull();
  });

  it("allows triple with pair to beat by triple rank", () => {
    const leadCards = [
      c("a", "spades", "7"),
      c("b", "hearts", "7"),
      c("c", "clubs", "7"),
      c("d", "spades", "4"),
      c("e", "hearts", "4"),
    ];
    const followCards = [
      c("f", "spades", "8"),
      c("g", "hearts", "8"),
      c("h", "clubs", "8"),
      c("i", "spades", "3"),
      c("j", "hearts", "3"),
    ];

    const lead = detectCombo(leadCards, THREE_PLAYER_LANDLORD_510K);
    const follow = detectCombo(followCards, THREE_PLAYER_LANDLORD_510K);
    expect(lead?.type).toBe("triple_with_pair");
    expect(follow?.type).toBe("triple_with_pair");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);
  });

  it("detects triple with single (三带一)", () => {
    const cards = [
      c("a", "spades", "9"),
      c("b", "hearts", "9"),
      c("c", "clubs", "9"),
      c("d", "diamonds", "4"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("triple_with_single");
    expect(combo?.mainRankValue).toBe(9);
  });

  it("compares triple with single by triple rank", () => {
    const lead = detectCombo(
      [c("a", "spades", "7"), c("b", "hearts", "7"), c("c", "clubs", "7"), c("d", "spades", "4")],
      THREE_PLAYER_LANDLORD_510K
    );
    const follow = detectCombo(
      [c("e", "spades", "8"), c("f", "hearts", "8"), c("g", "clubs", "8"), c("h", "hearts", "3")],
      THREE_PLAYER_LANDLORD_510K
    );
    expect(lead?.type).toBe("triple_with_single");
    expect(follow?.type).toBe("triple_with_single");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);
  });

  it("detects airplane without wings (飞机不带翅膀)", () => {
    const cards = [
      c("a", "spades", "4"),
      c("b", "hearts", "4"),
      c("c", "clubs", "4"),
      c("d", "spades", "5"),
      c("e", "hearts", "5"),
      c("f", "clubs", "5"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("airplane");
    expect(combo?.length).toBe(6);
  });

  it("compares airplane by highest triple and requires same length", () => {
    const lead = detectCombo(
      [c("a", "spades", "4"), c("b", "hearts", "4"), c("c", "clubs", "4"), c("d", "spades", "5"), c("e", "hearts", "5"), c("f", "clubs", "5")],
      THREE_PLAYER_LANDLORD_510K
    );
    const follow = detectCombo(
      [c("g", "spades", "5"), c("h", "hearts", "5"), c("i", "clubs", "5"), c("j", "spades", "6"), c("k", "hearts", "6"), c("l", "clubs", "6")],
      THREE_PLAYER_LANDLORD_510K
    );
    const longer = detectCombo(
      [
        c("m", "spades", "4"),
        c("n", "hearts", "4"),
        c("o", "clubs", "4"),
        c("p", "spades", "5"),
        c("q", "hearts", "5"),
        c("r", "clubs", "5"),
        c("s", "spades", "6"),
        c("t", "hearts", "6"),
        c("u", "clubs", "6"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    expect(lead?.type).toBe("airplane");
    expect(follow?.type).toBe("airplane");
    expect(longer?.type).toBe("airplane");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);
    expect(compareCombos(follow!, longer!, THREE_PLAYER_LANDLORD_510K)).toBeNull();
  });

  it("detects airplane with singles (飞机带单)", () => {
    const cards = [
      c("a", "spades", "6"),
      c("b", "hearts", "6"),
      c("c", "clubs", "6"),
      c("d", "spades", "7"),
      c("e", "hearts", "7"),
      c("f", "clubs", "7"),
      c("g", "diamonds", "3"),
      c("h", "diamonds", "9"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("airplane_with_singles");
    expect(combo?.length).toBe(8);
  });

  it("compares airplane with singles by highest triple and requires same length", () => {
    const lead = detectCombo(
      [
        c("a", "spades", "5"),
        c("b", "hearts", "5"),
        c("c", "clubs", "5"),
        c("d", "spades", "6"),
        c("e", "hearts", "6"),
        c("f", "clubs", "6"),
        c("g", "diamonds", "3"),
        c("h", "diamonds", "9"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    const follow = detectCombo(
      [
        c("i", "spades", "6"),
        c("j", "hearts", "6"),
        c("k", "clubs", "6"),
        c("l", "spades", "7"),
        c("m", "hearts", "7"),
        c("n", "clubs", "7"),
        c("o", "diamonds", "4"),
        c("p", "diamonds", "10"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    const longer = detectCombo(
      [
        c("q", "spades", "5"),
        c("r", "hearts", "5"),
        c("s", "clubs", "5"),
        c("t", "spades", "6"),
        c("u", "hearts", "6"),
        c("v", "clubs", "6"),
        c("w", "spades", "7"),
        c("x", "hearts", "7"),
        c("y", "clubs", "7"),
        c("z", "diamonds", "3"),
        c("aa", "diamonds", "8"),
        c("ab", "diamonds", "10"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    expect(lead?.type).toBe("airplane_with_singles");
    expect(follow?.type).toBe("airplane_with_singles");
    expect(longer?.type).toBe("airplane_with_singles");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);
    expect(compareCombos(follow!, longer!, THREE_PLAYER_LANDLORD_510K)).toBeNull();
  });

  it("detects four with two singles (四带二-两单)", () => {
    const cards = [
      c("a", "spades", "Q"),
      c("b", "hearts", "Q"),
      c("c", "clubs", "Q"),
      c("d", "diamonds", "Q"),
      c("e", "spades", "3"),
      c("f", "hearts", "9"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("four_with_two_singles");
    expect(combo?.length).toBe(6);
  });

  it("compares four with two singles by four-card rank", () => {
    const lead = detectCombo(
      [c("a", "spades", "8"), c("b", "hearts", "8"), c("c", "clubs", "8"), c("d", "diamonds", "8"), c("e", "spades", "3"), c("f", "hearts", "4")],
      THREE_PLAYER_LANDLORD_510K
    );
    const follow = detectCombo(
      [c("g", "spades", "9"), c("h", "hearts", "9"), c("i", "clubs", "9"), c("j", "diamonds", "9"), c("k", "spades", "5"), c("l", "hearts", "6")],
      THREE_PLAYER_LANDLORD_510K
    );
    expect(lead?.type).toBe("four_with_two_singles");
    expect(follow?.type).toBe("four_with_two_singles");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);
  });

  it("detects airplane with pairs (飞机带对)", () => {
    const cards = [
      c("a", "spades", "6"),
      c("b", "hearts", "6"),
      c("c", "clubs", "6"),
      c("d", "spades", "7"),
      c("e", "hearts", "7"),
      c("f", "clubs", "7"),
      c("g", "spades", "3"),
      c("h", "hearts", "3"),
      c("i", "spades", "9"),
      c("j", "hearts", "9"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("airplane_with_pairs");
    expect(combo?.length).toBe(10);
  });

  it("compares airplane with pairs by highest triple and requires same length", () => {
    const lead = detectCombo(
      [
        c("a", "spades", "4"),
        c("b", "hearts", "4"),
        c("c", "clubs", "4"),
        c("d", "spades", "5"),
        c("e", "hearts", "5"),
        c("f", "clubs", "5"),
        c("g", "spades", "3"),
        c("h", "hearts", "3"),
        c("i", "spades", "8"),
        c("j", "hearts", "8"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    const follow = detectCombo(
      [
        c("k", "spades", "5"),
        c("l", "hearts", "5"),
        c("m", "clubs", "5"),
        c("n", "spades", "6"),
        c("o", "hearts", "6"),
        c("p", "clubs", "6"),
        c("q", "spades", "4"),
        c("r", "hearts", "4"),
        c("s", "spades", "9"),
        c("t", "hearts", "9"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    const longer = detectCombo(
      [
        c("u", "spades", "5"),
        c("v", "hearts", "5"),
        c("w", "clubs", "5"),
        c("x", "spades", "6"),
        c("y", "hearts", "6"),
        c("z", "clubs", "6"),
        c("aa", "spades", "7"),
        c("ab", "hearts", "7"),
        c("ac", "clubs", "7"),
        c("ad", "spades", "3"),
        c("ae", "hearts", "3"),
        c("af", "spades", "4"),
        c("ag", "hearts", "4"),
        c("ah", "spades", "8"),
        c("ai", "hearts", "8"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    expect(lead?.type).toBe("airplane_with_pairs");
    expect(follow?.type).toBe("airplane_with_pairs");
    expect(longer?.type).toBe("airplane_with_pairs");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);
    expect(compareCombos(follow!, longer!, THREE_PLAYER_LANDLORD_510K)).toBeNull();
  });

  it("detects four with two pairs (四带两对)", () => {
    const cards = [
      c("a", "spades", "Q"),
      c("b", "hearts", "Q"),
      c("c", "clubs", "Q"),
      c("d", "diamonds", "Q"),
      c("e", "spades", "3"),
      c("f", "hearts", "3"),
      c("g", "spades", "9"),
      c("h", "hearts", "9"),
    ];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("four_with_two_pairs");
    expect(combo?.length).toBe(8);
  });

  it("compares four with two pairs by four-card rank", () => {
    const lead = detectCombo(
      [
        c("a", "spades", "8"),
        c("b", "hearts", "8"),
        c("c", "clubs", "8"),
        c("d", "diamonds", "8"),
        c("e", "spades", "3"),
        c("f", "hearts", "3"),
        c("g", "spades", "4"),
        c("h", "hearts", "4"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    const follow = detectCombo(
      [
        c("i", "spades", "9"),
        c("j", "hearts", "9"),
        c("k", "clubs", "9"),
        c("l", "diamonds", "9"),
        c("m", "spades", "5"),
        c("n", "hearts", "5"),
        c("o", "spades", "6"),
        c("p", "hearts", "6"),
      ],
      THREE_PLAYER_LANDLORD_510K
    );
    expect(lead?.type).toBe("four_with_two_pairs");
    expect(follow?.type).toBe("four_with_two_pairs");
    expect(canBeatLeadCombo(follow!, lead!, THREE_PLAYER_LANDLORD_510K)).toBe(true);
  });
});
