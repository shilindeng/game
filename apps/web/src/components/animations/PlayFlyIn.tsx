import type { FlyInProps } from "./motionTypes";
import "./animations.css";

export function PlayFlyIn({ active = false, delayMs = 0, from = "bottom", className = "", children }: FlyInProps) {
  return (
    <div
      className={`wg-play-fly-in ${className}`.trim()}
      data-active={active}
      data-from={from}
      style={{ animationDelay: `${delayMs}ms` }}
    >
      {children}
    </div>
  );
}
