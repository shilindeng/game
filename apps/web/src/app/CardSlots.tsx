import { useEffect, useState } from "react";
import { CardFan, PlayedStack, type GameCard, type PlayedStackEntry } from "../components/cards";

export type CardFanSlotProps = {
  cards: GameCard[];
  selectedIds: Set<string>;
  onToggle: (cardId: string) => void;
};

export type PlayedStackSlotProps = {
  entries: PlayedStackEntry[];
  scoreDelta?: number;
};

export function CardFanSlot(props: CardFanSlotProps) {
  const [compactLayout, setCompactLayout] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 960px), (pointer: coarse)").matches : false
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const media = window.matchMedia("(max-width: 960px), (pointer: coarse)");
    const sync = () => setCompactLayout(media.matches);
    sync();

    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", sync);
      return () => media.removeEventListener("change", sync);
    }

    media.addListener(sync);
    return () => media.removeListener(sync);
  }, []);

  return (
    <CardFan
      cards={props.cards}
      selectedCardIds={[...props.selectedIds]}
      layout={compactLayout ? "row" : "fan"}
      fanDepthPx={compactLayout ? 0 : 28}
      className={`wg-hand-fan${compactLayout ? " is-compact" : " is-showcase"}`}
      onToggleCard={(card) => props.onToggle(card.id)}
    />
  );
}

export function PlayedStackSlot({ entries, scoreDelta = 0 }: PlayedStackSlotProps) {
  if (entries.length === 0) {
    return <div className="played-stack-empty">等待首家出牌</div>;
  }

  return (
    <div className="played-stage" aria-label="桌面已出牌">
      <PlayedStack entries={entries} scoreDelta={scoreDelta} />
    </div>
  );
}
