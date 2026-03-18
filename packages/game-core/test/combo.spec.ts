import { describe, expect, it } from "vitest";
import { compareCombos, detectCombo } from "../src/combo";
import { THREE_PLAYER_LANDLORD_510K } from "../src/rules";
import type { Card } from "../src/types";

const c = (id: string, suit: Card["suit"], rank: Card["rank"]): Card => ({ id, suit, rank });

describe("510K combo detection", () => {
  it("detects suited 510K", () => {
    const cards = [c("a", "spades", "5"), c("b", "spades", "10"), c("c", "spades", "K")];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("suited_510k");
    expect(combo?.suit).toBe("spades");
  });

  it("detects unsuited 510K", () => {
    const cards = [c("a", "spades", "5"), c("b", "hearts", "10"), c("c", "clubs", "K")];
    const combo = detectCombo(cards, THREE_PLAYER_LANDLORD_510K);
    expect(combo?.type).toBe("unsuited_510k");
  });
});

describe("combo comparison", () => {
  it("ranks bomb above suited and unsuited 510K", () => {
    const bomb = detectCombo(
      [c("a", "spades", "9"), c("b", "hearts", "9"), c("c", "clubs", "9"), c("d", "diamonds", "9")],
      THREE_PLAYER_LANDLORD_510K
    );
    const suited510k = detectCombo(
      [c("e", "hearts", "5"), c("f", "hearts", "10"), c("g", "hearts", "K")],
      THREE_PLAYER_LANDLORD_510K
    );
    const unsuited510k = detectCombo(
      [c("h", "spades", "5"), c("i", "hearts", "10"), c("j", "clubs", "K")],
      THREE_PLAYER_LANDLORD_510K
    );
    expect(bomb && suited510k && unsuited510k).toBeTruthy();

    expect(compareCombos(bomb!, suited510k!, THREE_PLAYER_LANDLORD_510K)).toBe(1);
    expect(compareCombos(suited510k!, unsuited510k!, THREE_PLAYER_LANDLORD_510K)).toBe(1);
    expect(compareCombos(unsuited510k!, suited510k!, THREE_PLAYER_LANDLORD_510K)).toBe(-1);
  });

  it("lets big joker beat small joker", () => {
    const smallJoker = detectCombo([c("a", "joker", "RJ")], THREE_PLAYER_LANDLORD_510K);
    const bigJoker = detectCombo([c("b", "joker", "BJ")], THREE_PLAYER_LANDLORD_510K);

    expect(smallJoker?.type).toBe("single");
    expect(bigJoker?.type).toBe("single");
    expect(compareCombos(bigJoker!, smallJoker!, THREE_PLAYER_LANDLORD_510K)).toBe(1);
    expect(compareCombos(smallJoker!, bigJoker!, THREE_PLAYER_LANDLORD_510K)).toBe(-1);
  });
});
