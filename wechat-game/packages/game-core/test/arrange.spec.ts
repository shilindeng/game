import { describe, expect, it } from "vitest";
import { arrangeHandForDisplay } from "../src/arrange";
import { THREE_PLAYER_LANDLORD_510K } from "../src/rules";
import type { Card } from "../src/types";

const c = (id: string, suit: Card["suit"], rank: Card["rank"]): Card => ({ id, suit, rank });

describe("arrangeHandForDisplay", () => {
  it("moves suited 510K and joker bomb to the left", () => {
    const hand: Card[] = [
      c("a", "spades", "5"),
      c("b", "spades", "10"),
      c("c", "spades", "K"),
      c("d", "joker", "BJ"),
      c("e", "joker", "RJ"),
      c("f", "hearts", "A"),
      c("g", "diamonds", "3"),
    ];

    const arranged = arrangeHandForDisplay(hand, THREE_PLAYER_LANDLORD_510K);

    expect(arranged.map((x) => x.id).slice(0, 3)).toEqual(["c", "b", "a"]);
    expect(arranged.map((x) => x.id).slice(3, 5)).toEqual(["e", "d"]);

    // Multiset preserved
    expect(new Set(arranged.map((x) => x.id))).toEqual(new Set(hand.map((x) => x.id)));
  });

  it("moves unsuited 510K to the left when suited is not available", () => {
    const hand: Card[] = [
      c("k", "clubs", "K"),
      c("t", "hearts", "10"),
      c("f", "spades", "5"),
      c("x", "diamonds", "Q"),
    ];

    const arranged = arrangeHandForDisplay(hand, THREE_PLAYER_LANDLORD_510K);
    expect(arranged.map((x) => x.id).slice(0, 3)).toEqual(["k", "t", "f"]);
  });

  it("sorts remaining cards by rank desc", () => {
    const hand: Card[] = [
      c("a", "diamonds", "3"),
      c("b", "clubs", "A"),
      c("c", "spades", "2"),
      c("d", "hearts", "K"),
    ];

    const arranged = arrangeHandForDisplay(hand, THREE_PLAYER_LANDLORD_510K);
    expect(arranged.map((x) => x.rank)).toEqual(["2", "A", "K", "3"]);
  });
});

