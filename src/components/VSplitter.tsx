"use client";

import { useCallback, useRef } from "react";

/**
 * Draggable vertical divider. Reports the panel's new width while dragging;
 * double-click resets to the default. `side` tells which side of the handle
 * the resizable panel lives on (drag direction → width sign).
 */
export default function VSplitter({
  width,
  defaultWidth,
  onWidth,
  side,
  min,
  max,
}: {
  width: number;
  defaultWidth: number;
  onWidth: (w: number) => void;
  side: "left" | "right";
  min: number;
  max: number;
}) {
  const startX = useRef(0);
  const startW = useRef(width);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      startX.current = e.clientX;
      startW.current = width;
      const move = (ev: MouseEvent) => {
        const dx = ev.clientX - startX.current;
        const next = side === "left" ? startW.current + dx : startW.current - dx;
        onWidth(Math.min(max, Math.max(min, Math.round(next))));
      };
      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };
      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [width, onWidth, side, min, max],
  );

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      title="drag to resize · double-click to reset"
      onMouseDown={onMouseDown}
      onDoubleClick={() => onWidth(defaultWidth)}
      className="group relative w-1.5 shrink-0 cursor-col-resize select-none"
    >
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-(--border) transition-colors group-hover:bg-emerald-400/60 group-active:bg-emerald-400" />
    </div>
  );
}
