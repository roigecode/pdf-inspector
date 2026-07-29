"use client";

import { useRef, useState } from "react";

export default function Dropzone({
  title,
  subtitle,
  onFile,
  onSample,
  disabled,
}: {
  title: string;
  subtitle: string;
  onFile: (file: File) => void;
  onSample: () => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  return (
    <div className="w-full max-w-xl">
      <div
        role="button"
        tabIndex={0}
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (disabled) return;
          const f = e.dataTransfer.files?.[0];
          if (f) onFile(f);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-8 py-16 text-center transition-colors ${
          dragOver
            ? "border-emerald-400/60 bg-emerald-400/[0.06]"
            : "border-(--border-strong) bg-(--panel) hover:border-(--border-strong) hover:bg-(--panel-hover)"
        } ${disabled ? "pointer-events-none opacity-50" : ""}`}
      >
        <div className="font-mono text-2xl text-(--text-faint)">[⬇]</div>
        <p className="mt-4 text-lg font-medium text-(--text)">{title}</p>
        <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-(--text-faint)">{subtitle}</p>
        <p className="mt-4 font-mono text-[11px] text-(--text-faint)">drag &amp; drop or click to browse</p>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = "";
          }}
        />
      </div>
      <div className="mt-4 flex justify-center">
        <button
          onClick={onSample}
          disabled={disabled}
          className="rounded-md border border-(--border) bg-(--panel) px-4 py-2 font-mono text-xs text-(--text) transition-colors hover:border-(--border-strong) disabled:opacity-50"
        >
          Load sample file
        </button>
      </div>
    </div>
  );
}
