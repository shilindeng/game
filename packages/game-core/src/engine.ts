import { canBeatLeadCombo, detectCombo } from "./combo";
import { createDeck, dealLandlordRound, nextPlayerId, scoreCards, shuffleCards, sortCardsByRank, takeCardsByIds } from "./cards";
import { THREE_PLAYER_LANDLORD_510K } from "./rules";
import type { Card, EngineAction, EngineState, GameRuleSet, PlayerState, TrickSnapshot } from "./types";

const createEmptyTrickState = () => ({
  leadCombo: null,
  leaderPlayerId: null,
  passStreak: 0,
  tableCards: [] as Card[],
  plays: []
});

export const createInitialState = (ruleSet: GameRuleSet = THREE_PLAYER_LANDLORD_510K): EngineState => ({
  phase: "not_started",
  ruleSet,
  playerOrder: [],
  players: {},
  kittyCards: [],
  currentTurnPlayerId: null,
  firstPlayerId: null,
  landlordPlayerId: null,
  trick: createEmptyTrickState(),
  trickHistory: [],
  winnerPlayerId: null,
  lastError: null,
  seed: null
});

const withError = (state: EngineState, message: string): EngineState => ({
  ...state,
  lastError: message
});

const collectTrick = (state: EngineState, winnerPlayerId: string): EngineState => {
  const winner = state.players[winnerPlayerId];
  if (!winner) {
    return withError(state, "Winner does not exist.");
  }
  if (state.trick.tableCards.length === 0) {
    return withError(state, "No cards on table to collect.");
  }

  const gainedScore = scoreCards(state.trick.tableCards, state.ruleSet);
  const updatedWinner: PlayerState = {
    ...winner,
    capturedCards: [...winner.capturedCards, ...state.trick.tableCards],
    score: winner.score + gainedScore
  };

  const trickSnapshot: TrickSnapshot = {
    winnerPlayerId,
    cards: [...state.trick.tableCards],
    gainedScore,
    plays: [...state.trick.plays]
  };

  return {
    ...state,
    players: {
      ...state.players,
      [winnerPlayerId]: updatedWinner
    },
    trickHistory: [...state.trickHistory, trickSnapshot],
    trick: createEmptyTrickState(),
    currentTurnPlayerId: winnerPlayerId,
    lastError: null
  };
};

const startRound = (state: EngineState, playerIds: string[], seed?: number | string): EngineState => {
  const uniqueIds = [...new Set(playerIds)];
  if (uniqueIds.length !== state.ruleSet.playerCount) {
    return withError(state, `Expected ${state.ruleSet.playerCount} players.`);
  }

  const deck = shuffleCards(createDeck(state.ruleSet), seed);
  const { hands, kittyCards } = dealLandlordRound(deck, uniqueIds, state.ruleSet);
  const players = Object.fromEntries(
    uniqueIds.map((id) => [
      id,
      {
        id,
        hand: hands[id],
        capturedCards: [],
        score: 0
      } satisfies PlayerState
    ])
  );

  return {
    ...state,
    phase: "awaiting_first_player",
    playerOrder: uniqueIds,
    players,
    kittyCards,
    currentTurnPlayerId: null,
    firstPlayerId: null,
    landlordPlayerId: null,
    trick: createEmptyTrickState(),
    trickHistory: [],
    winnerPlayerId: null,
    lastError: null,
    seed: seed ?? null
  };
};

const setFirstPlayer = (state: EngineState, playerId: string, takeKitty = true): EngineState => {
  if (state.phase !== "awaiting_first_player") {
    return withError(state, "Round is not waiting for first player.");
  }
  const player = state.players[playerId];
  if (!player) {
    return withError(state, "First player not found.");
  }

  const nextPlayers = { ...state.players };
  let nextKitty = state.kittyCards;
  if (takeKitty && state.kittyCards.length > 0) {
    nextPlayers[playerId] = {
      ...player,
      hand: sortCardsByRank([...player.hand, ...state.kittyCards])
    };
    nextKitty = [];
  }

  return {
    ...state,
    phase: "playing",
    players: nextPlayers,
    kittyCards: nextKitty,
    firstPlayerId: playerId,
    landlordPlayerId: playerId,
    currentTurnPlayerId: playerId,
    lastError: null
  };
};

const playCards = (state: EngineState, playerId: string, cardIds: string[]): EngineState => {
  if (state.phase !== "playing") {
    return withError(state, "Round is not in playing phase.");
  }
  if (state.currentTurnPlayerId !== playerId) {
    return withError(state, "Not this player's turn.");
  }
  if (cardIds.length === 0) {
    return withError(state, "No cards selected.");
  }

  const player = state.players[playerId];
  if (!player) {
    return withError(state, "Player not found.");
  }

  let selected: Card[] = [];
  let rest: Card[] = [];
  try {
    const extracted = takeCardsByIds(player.hand, cardIds);
    selected = extracted.selected;
    rest = extracted.rest;
  } catch {
    return withError(state, "Selected cards are not all in player's hand.");
  }

  const combo = detectCombo(selected, state.ruleSet);
  if (!combo) {
    return withError(state, "Invalid combo.");
  }
  if (!canBeatLeadCombo(combo, state.trick.leadCombo, state.ruleSet)) {
    return withError(state, "Combo cannot beat current lead combo.");
  }

  const updatedPlayer: PlayerState = {
    ...player,
    hand: sortCardsByRank(rest)
  };
  const updatedTrick = {
    leadCombo: combo,
    leaderPlayerId: playerId,
    passStreak: 0,
    tableCards: [...state.trick.tableCards, ...selected],
    plays: [
      ...state.trick.plays,
      {
        playerId,
        kind: "play" as const,
        cards: selected,
        combo
      }
    ]
  };

  let nextState: EngineState = {
    ...state,
    players: {
      ...state.players,
      [playerId]: updatedPlayer
    },
    trick: updatedTrick,
    currentTurnPlayerId: nextPlayerId(state.playerOrder, playerId),
    lastError: null
  };

  if (updatedPlayer.hand.length === 0) {
    nextState = collectTrick(nextState, playerId);
    nextState = {
      ...nextState,
      phase: "finished",
      winnerPlayerId: playerId,
      currentTurnPlayerId: null
    };
  }

  return nextState;
};

const passTurn = (state: EngineState, playerId: string): EngineState => {
  if (state.phase !== "playing") {
    return withError(state, "Round is not in playing phase.");
  }
  if (state.currentTurnPlayerId !== playerId) {
    return withError(state, "Not this player's turn.");
  }
  if (!state.trick.leadCombo) {
    return withError(state, "Cannot pass when no lead combo exists.");
  }

  const updatedTrick = {
    ...state.trick,
    passStreak: state.trick.passStreak + 1,
    plays: [
      ...state.trick.plays,
      {
        playerId,
        kind: "pass" as const,
        cards: [],
        combo: null
      }
    ]
  };

  let nextState: EngineState = {
    ...state,
    trick: updatedTrick,
    currentTurnPlayerId: nextPlayerId(state.playerOrder, playerId),
    lastError: null
  };

  if (updatedTrick.passStreak >= state.playerOrder.length - 1 && updatedTrick.leaderPlayerId) {
    nextState = collectTrick(nextState, updatedTrick.leaderPlayerId);
  }

  return nextState;
};

export const reduceEngineState = (state: EngineState, action: EngineAction): EngineState => {
  switch (action.type) {
    case "start_round":
      return startRound(state, action.playerIds, action.seed);
    case "set_first_player":
      return setFirstPlayer(state, action.playerId, action.takeKitty ?? true);
    case "play_cards":
      return playCards(state, action.playerId, action.cardIds);
    case "pass_turn":
      return passTurn(state, action.playerId);
    case "collect_trick": {
      if (state.phase !== "playing") {
        return withError(state, "Round is not in playing phase.");
      }
      const winnerId = action.winnerId ?? state.trick.leaderPlayerId;
      if (!winnerId) {
        return withError(state, "No trick leader to collect cards.");
      }
      return collectTrick(state, winnerId);
    }
    default:
      return state;
  }
};
