import type { CSSProperties } from "react";
import { SelectionLift } from "../animations/SelectionLift";
import type { CardSize, GameCard, Rank } from "./cardTypes";
import "./CardFace.css";

export interface CardFaceProps {
  card: GameCard;
  size?: CardSize;
  selected?: boolean;
  disabled?: boolean;
  reveal?: boolean;
  emphasis?: "none" | "score" | "winner";
  className?: string;
  onClick?: (card: GameCard) => void;
}

const SUIT_GLYPH: Record<GameCard["suit"], string> = {
  spades: "\u2660",
  hearts: "\u2665",
  clubs: "\u2663",
  diamonds: "\u2666",
  joker: "\u2605",
};

const SUIT_TONE: Record<GameCard["suit"], "red" | "black" | "gold"> = {
  spades: "black",
  hearts: "red",
  clubs: "black",
  diamonds: "red",
  joker: "gold",
};

const SCORE_RANKS: ReadonlySet<Rank> = new Set(["5", "10", "K"]);

const CARD_SIZE_STYLE: Record<CardSize, CSSProperties> = {
  sm: { width: 64, height: 92 },
  md: { width: 84, height: 120 },
  lg: { width: 104, height: 150 },
};

function ScoreOrnament({ rank }: { rank: Rank }) {
  if (rank === "5") {
    return (
      <svg className="wg-score-ornament wg-score-ornament-5" viewBox="0 0 100 100" aria-hidden="true">
        <path d="M18 64c0-23 16-42 37-42 18 0 33 13 35 31" />
        <path d="M22 75c11-13 26-19 43-17 11 1 19 6 28 14" />
        <g>
          <ellipse cx="28" cy="58" rx="9" ry="7" />
          <ellipse cx="43" cy="51" rx="9" ry="7" />
          <ellipse cx="59" cy="48" rx="9" ry="7" />
          <ellipse cx="74" cy="52" rx="9" ry="7" />
          <ellipse cx="35" cy="69" rx="9" ry="7" />
          <ellipse cx="51" cy="65" rx="9" ry="7" />
          <ellipse cx="67" cy="66" rx="9" ry="7" />
        </g>
      </svg>
    );
  }

  if (rank === "10") {
    return (
      <svg className="wg-score-ornament wg-score-ornament-10" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="8" />
        <path d="M50 14c9 12 12 21 8 29-3 7-10 10-8 20-7-8-11-13-11-20 0-10 7-18 11-29Z" />
        <path d="M86 50c-12 9-21 12-29 8-7-3-10-10-20-8 8-7 13-11 20-11 10 0 18 7 29 11Z" />
        <path d="M50 86c-9-12-12-21-8-29 3-7 10-10 8-20 7 8 11 13 11 20 0 10-7 18-11 29Z" />
        <path d="M14 50c12-9 21-12 29-8 7 3 10 10 20 8-8 7-13 11-20 11-10 0-18-7-29-11Z" />
      </svg>
    );
  }

  if (rank === "K") {
    return (
      <svg className="wg-score-ornament wg-score-ornament-k" viewBox="0 0 100 100" aria-hidden="true">
        <path d="M16 72h68l-4 12H20l-4-12Z" />
        <path d="M18 70 30 34l20 20 20-20 12 36H18Z" />
        <circle cx="30" cy="30" r="6" />
        <circle cx="50" cy="18" r="7" />
        <circle cx="70" cy="30" r="6" />
      </svg>
    );
  }

  return null;
}

function isScoreRank(rank: Rank): boolean {
  return SCORE_RANKS.has(rank);
}

function scoreRankClass(rank: Rank): string {
  if (rank === "5") {
    return "wg-score-rank-5";
  }
  if (rank === "10") {
    return "wg-score-rank-10";
  }
  if (rank === "K") {
    return "wg-score-rank-k";
  }
  return "wg-score-rank-none";
}

function scoreChipText(rank: Rank): string {
  if (rank === "5") return "5分";
  if (rank === "10" || rank === "K") return "10分";
  return "";
}

export function CardFace({
  card,
  size = "md",
  selected = false,
  disabled = false,
  reveal = true,
  emphasis = "none",
  className = "",
  onClick,
}: CardFaceProps) {
  const isScore = isScoreRank(card.rank);
  const isJoker = card.suit === "joker";
  const tone = SUIT_TONE[card.suit];
  const cls = [
    "wg-card-face",
    `wg-card-${size}`,
    `wg-card-tone-${tone}`,
    scoreRankClass(card.rank),
    isJoker ? "is-joker" : "",
    isJoker ? (card.rank === "BJ" ? "is-joker-big" : "is-joker-small") : "",
    selected ? "is-selected" : "",
    disabled ? "is-disabled" : "",
    isScore ? "is-score-card" : "",
    emphasis !== "none" ? `is-${emphasis}` : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const handleClick = () => {
    if (!disabled) {
      onClick?.(card);
    }
  };

  return (
    <SelectionLift active={selected}>
      <button
        type="button"
        className={cls}
        style={CARD_SIZE_STYLE[size]}
        onClick={handleClick}
        aria-label={`${card.rank}${SUIT_GLYPH[card.suit]}`}
      >
        {reveal ? (
          isJoker ? (
            <>
              <span className="wg-card-frame" aria-hidden="true" />
              <JokerFace rank={card.rank} />
            </>
          ) : (
            <>
              <span className="wg-card-frame" aria-hidden="true" />
              <span className="wg-card-grain" aria-hidden="true" />
              <span className="wg-card-rank wg-card-rank-top">{card.rank}</span>
              <span className="wg-card-suit wg-card-suit-top">{SUIT_GLYPH[card.suit]}</span>
              <span className="wg-card-rank wg-card-rank-bottom">{card.rank}</span>
              <span className="wg-card-suit wg-card-suit-bottom">{SUIT_GLYPH[card.suit]}</span>
              <span className="wg-card-watermark" aria-hidden="true">
                {SUIT_GLYPH[card.suit]}
              </span>
              <div className="wg-card-center">
                <span className="wg-card-rank-core">{card.rank}</span>
                <span className="wg-card-suit-core">{SUIT_GLYPH[card.suit]}</span>
              </div>
              <span className="wg-card-pip-large" aria-hidden="true">
                {SUIT_GLYPH[card.suit]}
              </span>
              {isScore ? <ScoreOrnament rank={card.rank} /> : null}
              {isScore ? <span className="wg-score-chip wg-score-chip-top">{scoreChipText(card.rank)}</span> : null}
              {isScore ? <span className="wg-score-chip wg-score-chip-bottom">{scoreChipText(card.rank)}</span> : null}
              {isScore ? <span className="wg-score-rare-shine" aria-hidden="true" /> : null}
              {isScore ? <span className="wg-score-rare-ring" aria-hidden="true" /> : null}
            </>
          )
        ) : (
          <div className="wg-card-back" />
        )}
      </button>
    </SelectionLift>
  );
}

function JokerFace({ rank }: { rank: Rank }) {
  const title = rank === "BJ" ? "大王" : "小王";
  const variant = rank === "BJ" ? "big" : "small";

  return (
    <>
      <div className="wg-joker-rail wg-joker-rail-left" aria-hidden="true">
        <span className="wg-joker-rail-text">JOKER</span>
      </div>
      <div className="wg-joker-rail wg-joker-rail-right" aria-hidden="true">
        <span className="wg-joker-rail-text">JOKER</span>
      </div>

      <span className="wg-joker-corner wg-joker-corner-top" aria-hidden="true">
        {title}
      </span>
      <span className="wg-joker-corner wg-joker-corner-bottom" aria-hidden="true">
        {title}
      </span>

      <div className="wg-joker-center">
        <JokerIcon variant={variant} />
        <div className="wg-joker-title">{title}</div>
        <div className="wg-joker-sub">JOKER</div>
      </div>

      <div className="wg-joker-sparkles" aria-hidden="true">
        <span className="wg-joker-spark s1" />
        <span className="wg-joker-spark s2" />
        <span className="wg-joker-spark s3" />
        <span className="wg-joker-spark s4" />
        <span className="wg-joker-spark s5" />
        <span className="wg-joker-spark s6" />
      </div>
    </>
  );
}

function JokerIcon({ variant }: { variant: "big" | "small" }) {
  if (variant === "big") {
    return (
      <svg className="wg-joker-icon is-big" viewBox="0 0 100 100" aria-hidden="true">
        <path className="wg-joker-icon-fill" d="M18 70h64l-6 16H24l-6-16Z" />
        <path className="wg-joker-icon-fill" d="M22 68 34 30l16 18 16-18 12 38H22Z" />
        <circle className="wg-joker-icon-gem" cx="34" cy="28" r="6" />
        <circle className="wg-joker-icon-gem" cx="50" cy="20" r="7" />
        <circle className="wg-joker-icon-gem" cx="66" cy="28" r="6" />
      </svg>
    );
  }

  return (
    <svg className="wg-joker-icon is-small" viewBox="0 0 100 100" aria-hidden="true">
      <path
        className="wg-joker-icon-fill"
        d="M22 76c5-22 18-34 28-38 10 4 23 16 28 38-10 6-19 8-28 8s-18-2-28-8Z"
      />
      <path className="wg-joker-icon-stroke" d="M50 36c-10 6-20 16-24 36" />
      <path className="wg-joker-icon-stroke" d="M50 36c10 6 20 16 24 36" />
      <circle className="wg-joker-icon-gem" cx="26" cy="52" r="6" />
      <circle className="wg-joker-icon-gem" cx="74" cy="52" r="6" />
      <path className="wg-joker-icon-base" d="M28 76h44c0 0-2 10-22 10s-22-10-22-10Z" />
    </svg>
  );
}
