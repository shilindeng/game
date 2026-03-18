import { PlayFlyIn } from "../animations/PlayFlyIn";
import { ScoreHighlight } from "../animations/ScoreHighlight";
import { CardFace } from "./CardFace";
import type { PlayedStackEntry, Rank } from "./cardTypes";
import "./PlayedStack.css";

export interface PlayedStackProps {
  entries: PlayedStackEntry[];
  className?: string;
  scoreDelta?: number;
  animateLatest?: boolean;
}

type ComboFx = "normal" | "510k_suited" | "510k_unsuited" | "bomb" | "joker_bomb";

export function PlayedStack({
  entries,
  className = "",
  scoreDelta = 0,
  animateLatest = true,
}: PlayedStackProps) {
  return (
    <section className={`wg-played-stack ${className}`.trim()} aria-label="played cards area">
      {entries.map((entry) => {
        const latest = Boolean(entry.isLatest);
        const comboFx = resolveComboFx(entry);
        const burst = comboFx !== "normal";

        return (
          <div
            className={`wg-played-lane ${latest ? "is-latest" : ""} ${burst ? `is-${comboFx}` : ""}`.trim()}
            key={entry.id}
            data-seat={entry.seat ?? "top"}
          >
            <header className="wg-played-lane-header">
              <span className="wg-played-player">{entry.playerName}</span>
              {burst ? <span className="wg-played-combo-tag">{renderComboTag(comboFx)}</span> : null}
            </header>
            <div className="wg-played-row">
              {entry.cards.map((card, index) => (
                <PlayFlyIn
                  key={card.id}
                  active={animateLatest && latest}
                  delayMs={index * 40}
                  from={entry.seat === "left" ? "left" : entry.seat === "right" ? "right" : "bottom"}
                  className={burst && latest ? "is-burst" : ""}
                >
                  <CardFace card={card} size="sm" emphasis={latest ? "winner" : "none"} />
                </PlayFlyIn>
              ))}
            </div>
            {burst && latest ? <div className={`wg-combo-burst is-${comboFx}`} aria-hidden="true" /> : null}
          </div>
        );
      })}
      <ScoreHighlight value={scoreDelta} active={scoreDelta > 0} />
    </section>
  );
}

function resolveComboFx(entry: PlayedStackEntry): ComboFx {
  if (entry.comboType && entry.comboType !== "normal") {
    return entry.comboType;
  }

  const cards = entry.cards;
  const ranks = cards.map((card) => card.rank);
  const suits = cards.map((card) => card.suit);
  const uniqueRanks = new Set(ranks);
  const uniqueSuits = new Set(suits);

  if (cards.length === 2 && uniqueRanks.has("BJ") && uniqueRanks.has("SJ")) {
    return "joker_bomb";
  }

  if (cards.length === 4 && uniqueRanks.size === 1) {
    return "bomb";
  }

  if (cards.length === 3 && is510K(ranks)) {
    return uniqueSuits.size === 1 ? "510k_suited" : "510k_unsuited";
  }

  return "normal";
}

function is510K(ranks: Rank[]): boolean {
  const set = new Set(ranks);
  return set.has("5") && set.has("10") && set.has("K") && set.size === 3;
}

function renderComboTag(comboFx: ComboFx): string {
  if (comboFx === "510k_suited") {
    return "同花 510K";
  }
  if (comboFx === "510k_unsuited") {
    return "副 510K";
  }
  if (comboFx === "joker_bomb") {
    return "王炸";
  }
  if (comboFx === "bomb") {
    return "炸弹";
  }
  return "";
}
