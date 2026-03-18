import type { ScoreHighlightProps } from "./motionTypes";
import "./animations.css";

export function ScoreHighlight({
  value,
  active = false,
  label = "收分",
  className = "",
}: ScoreHighlightProps) {
  if (!active) {
    return null;
  }

  return (
    <aside className={`wg-score-highlight ${className}`.trim()} data-active={active} aria-live="polite">
      <span className="wg-score-label">{label}</span>
      <strong className="wg-score-value">+{value}</strong>
    </aside>
  );
}
