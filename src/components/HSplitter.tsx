"use client";

import { useCallback, useRef } from "react";

/**
 * Draggable horizontal divider between stacked panels. `anchor` tells which
 * side of the handle the resizable panel is on. Double-click resets.
 */
export default function HSplitter({
  height,
  defaultHeight,
  onHeight,
  anchor,
  min,
  max,
}: {
  height: number;
  defaultHeight: number;
  onHeight: (h: number) => void;
  /** the resizable panel sits above or below this handle */
  anchor: "above" | "below";
  min: number;
  max: number;
}) {
  const startY = useRef(0);
  const startH = useRef(height);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      startY.current = e.clientY;
      startH.current = height;
      const move = (ev: MouseEvent) => {
        const dy = ev.clientY - startY.current;
        const next = anchor === "above" ? startH.current + dy : startH.current - dy;
        onHeight(Math.min(max, Math.max(min, Math.round(next))));
      };
      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };
      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
      document.body.style.cursor = "row-resize";
      document.body.style.userSelect = "none";
    },
    [height, onHeight, anchor, min, max],
  );

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      title="drag to resize · double-click to reset"
      onMouseDown={onMouseDown}
      onDoubleClick={() => onHeight(defaultHeight)}
      className="group relative h-1.5 shrink-0 cursor-row-resize select-none"
    >
      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-(--border) transition-colors group-hover:bg-emerald-400/60 group-active:bg-emerald-400" />
    </div>
  );
}
