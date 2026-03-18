import type { ReactNode } from "react";

export interface MotionContainerProps {
  active?: boolean;
  className?: string;
  children: ReactNode;
}

export interface FlyInProps extends MotionContainerProps {
  delayMs?: number;
  from?: "bottom" | "left" | "right";
}

export interface ScoreHighlightProps {
  value: number | string;
  active?: boolean;
  label?: string;
  className?: string;
}
