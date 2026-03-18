import type { MotionContainerProps } from "./motionTypes";
import "./animations.css";

export function SelectionLift({ active = false, className = "", children }: MotionContainerProps) {
  return (
    <div className={`wg-selection-lift ${className}`.trim()} data-active={active}>
      {children}
    </div>
  );
}
