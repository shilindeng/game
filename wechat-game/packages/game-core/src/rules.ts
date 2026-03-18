import type { GameRuleSet } from "./types";

export const THREE_PLAYER_LANDLORD_510K: GameRuleSet = {
  id: "three-player-landlord-510k",
  name: "Three Player Landlord 510K",
  playerCount: 3,
  deckCount: 1,
  includeJokers: true,
  dealing: {
    handSize: 17,
    kittySize: 3
  },
  scoring: {
    scoreCards: [
      { rank: "5", points: 5 },
      { rank: "10", points: 10 },
      { rank: "K", points: 10 }
    ]
  },
  combos: {
    straightMinLength: 5,
    allow510K: true,
    suited510KBeatsUnsuited: true,
    suited510KSuitOrder: ["spades", "hearts", "clubs", "diamonds"],
    bombHierarchy: ["joker_bomb", "bomb", "suited_510k", "unsuited_510k"]
  }
};
