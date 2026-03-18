import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { CardFace } from "./CardFace";
import type { GameCard } from "./cardTypes";
import "./CardFan.css";

export interface CardFanProps {
  cards: GameCard[];
  selectedCardIds?: ReadonlyArray<string>;
  disabled?: boolean;
  reveal?: boolean;
  className?: string;
  spreadDeg?: number;
  fanDepthPx?: number;
  layout?: "fan" | "row";
  onToggleCard?: (card: GameCard) => void;
}

function toSet(ids: ReadonlyArray<string> | undefined) {
  return new Set(ids ?? []);
}

interface DragIntent {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  startCardId: string;
  mode: "select" | "deselect";
  activated: boolean;
  canceled: boolean;
}

export function CardFan({
  cards,
  selectedCardIds,
  disabled = false,
  reveal = true,
  className = "",
  spreadDeg = 34,
  fanDepthPx = 24,
  layout = "fan",
  onToggleCard,
}: CardFanProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const dragModeRef = useRef<"select" | "deselect" | null>(null);
  const dragVisitedRef = useRef<Set<string>>(new Set());
  const liveSelectedRef = useRef<Set<string>>(new Set(selectedCardIds ?? []));
  const suppressClickCardIdRef = useRef<string | null>(null);
  const dragIntentRef = useRef<DragIntent | null>(null);
  const [hostWidth, setHostWidth] = useState<number>(0);
  const [dragging, setDragging] = useState(false);
  const selected = toSet(selectedCardIds);
  const count = cards.length;
  const coarsePointer =
    typeof window !== "undefined" ? window.matchMedia("(hover: none), (pointer: coarse)").matches : false;

  useEffect(() => {
    liveSelectedRef.current = new Set(selectedCardIds ?? []);
  }, [selectedCardIds]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) {
      return;
    }

    const update = () => setHostWidth(el.getBoundingClientRect().width);
    update();

    const observer = new ResizeObserver(() => update());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isRow = layout === "row";
  const stepDeg = count <= 1 ? 0 : spreadDeg / (count - 1);
  const startDeg = count <= 1 ? 0 : -spreadDeg / 2;
  const compact = hostWidth > 0 && hostWidth < 880;
  const tightHand = compact || count >= 11;
  const depthPx = isRow ? 0 : tightHand ? fanDepthPx * 0.86 : fanDepthPx;
  const cardSize = tightHand ? "sm" : "md";
  const cardWidth = tightHand ? 64 : 84;
  const rowBudgetStep =
    count <= 1 || hostWidth <= 0 ? (tightHand ? 14 : 18) : Math.max(0, hostWidth - cardWidth) / (count - 1);
  const rowCompression = count >= 13 ? 0.84 : count >= 10 ? 0.92 : 1;
  const rowMinStep = coarsePointer ? (tightHand ? 18 : 24) : tightHand ? 8 : 11;
  const rowMaxStep = coarsePointer ? (tightHand ? 34 : 42) : tightHand ? 28 : 36;
  const rowStepPx = clamp(rowMinStep, rowMaxStep, rowBudgetStep * rowCompression);
  const fanBudgetStep = count <= 1 || hostWidth <= 0 ? 18 : (hostWidth * (tightHand ? 0.52 : 0.6)) / (count - 1);
  const fanStepPx = clamp(tightHand ? 12 : 15, tightHand ? 20 : 25, fanBudgetStep);
  const rowScale =
    isRow && count > 1 && hostWidth > 0 && !coarsePointer
      ? clamp(0.82, 1, (hostWidth / Math.max(count * cardWidth, 1)) * 1.12)
      : 1;
  const stepPx = isRow ? rowStepPx : fanStepPx;
  const rowTrackWidth = count <= 1 ? cardWidth : cardWidth + stepPx * (count - 1) + 24;
  const hostStyle = isRow
    ? ({
        width: `max(100%, ${Math.ceil(rowTrackWidth)}px)`,
      } as CSSProperties)
    : undefined;

  useEffect(() => {
    const endDrag = (event?: PointerEvent | Event) => {
      const intent = dragIntentRef.current;
      if (event && "pointerId" in event && intent && event.pointerId !== intent.pointerId) {
        return;
      }
      dragIntentRef.current = null;
      dragModeRef.current = null;
      dragVisitedRef.current.clear();
      setDragging(false);
    };

    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    return () => {
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, []);

  const applyDragCard = (cardId: string) => {
    if (!onToggleCard || !dragModeRef.current || dragVisitedRef.current.has(cardId)) {
      return;
    }
    const card = cards.find((item) => item.id === cardId);
    if (!card) {
      return;
    }

    const isSelected = liveSelectedRef.current.has(cardId);
    if (dragModeRef.current === "select" && !isSelected) {
      onToggleCard(card);
      liveSelectedRef.current.add(cardId);
    }
    if (dragModeRef.current === "deselect" && isSelected) {
      onToggleCard(card);
      liveSelectedRef.current.delete(cardId);
    }
    dragVisitedRef.current.add(cardId);
  };

  const activateDrag = (intent: DragIntent) => {
    if (intent.activated || intent.canceled) {
      return;
    }
    intent.activated = true;
    dragModeRef.current = intent.mode;
    dragVisitedRef.current = new Set();
    suppressClickCardIdRef.current = intent.startCardId;
    setDragging(true);
    applyDragCard(intent.startCardId);
  };

  const beginDrag = (cardId: string, event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !onToggleCard || event.button !== 0 || !event.isPrimary) {
      return;
    }
    suppressClickCardIdRef.current = null;
    const intent: DragIntent = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      startCardId: cardId,
      mode: liveSelectedRef.current.has(cardId) ? "deselect" : "select",
      activated: false,
      canceled: false,
    };
    dragIntentRef.current = intent;
    if (event.currentTarget.setPointerCapture) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // noop
      }
    }
    if (event.pointerType === "mouse") {
      event.preventDefault();
      activateDrag(intent);
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const intent = dragIntentRef.current;
    if (!intent || intent.canceled || event.pointerId !== intent.pointerId) {
      return;
    }

    if (!intent.activated) {
      const deltaX = event.clientX - intent.startX;
      const deltaY = event.clientY - intent.startY;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);
      const startDistance = intent.pointerType === "mouse" ? 1 : coarsePointer ? 12 : 8;
      const cancelDistanceY = coarsePointer ? 18 : 12;

      if (intent.pointerType !== "mouse" && absY > cancelDistanceY && absY > absX * 1.1) {
        intent.canceled = true;
        return;
      }

      if (absX + absY < startDistance) {
        return;
      }

      activateDrag(intent);
    }

    if (!dragModeRef.current || !intent.activated) {
      return;
    }
    if (intent.pointerType !== "mouse") {
      event.preventDefault();
    }
    const hit = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    const cardEl = hit?.closest<HTMLElement>("[data-card-id]");
    const cardId = cardEl?.dataset.cardId;
    if (cardId) {
      applyDragCard(cardId);
    }
  };

  return (
    <div
      ref={hostRef}
      className={`wg-card-fan ${isRow ? "is-row" : ""} ${coarsePointer ? "is-coarse" : ""} ${dragging ? "is-dragging" : ""} ${className}`.trim()}
      style={hostStyle}
      role="listbox"
      aria-label="player hand cards"
      onPointerMove={handlePointerMove}
    >
      {cards.map((card, index) => {
        const angle = isRow ? 0 : startDeg + stepDeg * index;
        const centerOffset = index - (count - 1) / 2;
        const isSelected = selected.has(card.id);
        const style = {
          "--fan-angle": `${angle}deg`,
          "--fan-y": `${isRow ? 0 : Math.abs(centerOffset) * (tightHand ? 0.56 : 0.8)}px`,
          "--fan-x": `${centerOffset * stepPx}px`,
          "--fan-depth": `${depthPx}px`,
          "--fan-scale": `${rowScale}`,
          "--fan-z": `${index + 1}`,
        } as CSSProperties;

        return (
          <div
            className={`wg-card-fan-item ${isSelected ? "is-selected" : ""}`}
            style={style}
            key={card.id}
            data-card-id={card.id}
            onPointerDown={(event) => beginDrag(card.id, event)}
          >
            <CardFace
              card={card}
              size={cardSize}
              selected={isSelected}
              disabled={disabled}
              reveal={reveal}
              emphasis={isSelected ? "score" : "none"}
              onClick={(clicked) => {
                if (suppressClickCardIdRef.current === clicked.id) {
                  suppressClickCardIdRef.current = null;
                  return;
                }
                onToggleCard?.(clicked);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

function clamp(min: number, max: number, value: number): number {
  return Math.min(max, Math.max(min, value));
}
