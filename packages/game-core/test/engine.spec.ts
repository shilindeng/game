import { describe, expect, it } from "vitest";
import { createInitialState, reduceEngineState } from "../src/engine";
import { THREE_PLAYER_LANDLORD_510K } from "../src/rules";
import type { Card, EngineState } from "../src/types";

const c = (id: string, suit: Card["suit"], rank: Card["rank"]): Card => ({ id, suit, rank });

const createPlayingStateForPassCollect = (): EngineState => ({
  phase: "playing",
  ruleSet: THREE_PLAYER_LANDLORD_510K,
  playerOrder: ["p1", "p2", "p3"],
  players: {
    p1: {
      id: "p1",
      hand: [c("p1-3", "spades", "3"), c("p1-6", "hearts", "6")],
      capturedCards: [],
      score: 0
    },
    p2: {
      id: "p2",
      hand: [c("p2-4", "spades", "4")],
      capturedCards: [],
      score: 0
    },
    p3: {
      id: "p3",
      hand: [c("p3-5", "spades", "5")],
      capturedCards: [],
      score: 0
    }
  },
  kittyCards: [],
  currentTurnPlayerId: "p1",
  firstPlayerId: "p1",
  landlordPlayerId: "p1",
  trick: {
    leadCombo: null,
    leaderPlayerId: null,
    passStreak: 0,
    tableCards: [],
    plays: []
  },
  trickHistory: [],
  winnerPlayerId: null,
  lastError: null,
  seed: null
});

describe("engine basics", () => {
  it("starts round and sets first player with kitty", () => {
    const initial = createInitialState();
    const afterStart = reduceEngineState(initial, {
      type: "start_round",
      playerIds: ["a", "b", "c"],
      seed: 42
    });
    expect(afterStart.phase).toBe("awaiting_first_player");
    expect(afterStart.kittyCards.length).toBe(3);

    const afterSetFirst = reduceEngineState(afterStart, {
      type: "set_first_player",
      playerId: "a",
      takeKitty: true
    });
    expect(afterSetFirst.phase).toBe("playing");
    expect(afterSetFirst.currentTurnPlayerId).toBe("a");
    expect(afterSetFirst.kittyCards.length).toBe(0);
    expect(afterSetFirst.players.a.hand.length).toBe(20);
  });

  it("collects trick after two passes", () => {
    let state = createPlayingStateForPassCollect();
    state = reduceEngineState(state, {
      type: "play_cards",
      playerId: "p1",
      cardIds: ["p1-3"]
    });
    expect(state.currentTurnPlayerId).toBe("p2");

    state = reduceEngineState(state, {
      type: "pass_turn",
      playerId: "p2"
    });
    expect(state.currentTurnPlayerId).toBe("p3");

    state = reduceEngineState(state, {
      type: "pass_turn",
      playerId: "p3"
    });
    expect(state.currentTurnPlayerId).toBe("p1");
    expect(state.trick.tableCards.length).toBe(0);
    expect(state.players.p1.capturedCards.length).toBe(1);
  });
});
