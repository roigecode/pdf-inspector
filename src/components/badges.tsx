import type { Removability, WatermarkClass } from "@/domain/watermark/model";

const CLASS_STYLES: Record<WatermarkClass, string> = {
  artifact: "border-(--line) text-(--line)",
  "vector-profile": "border-(--signal) text-(--signal)",
  annotation: "border-sky-400/30 bg-sky-400/10 text-sky-300",
  ocg: "border-violet-400/30 bg-violet-400/10 text-violet-300",
  xobject: "border-amber-400/30 bg-amber-400/10 text-amber-300",
  "content-stream": "border-rose-400/30 bg-rose-400/10 text-rose-300",
  raster: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  "invisible-text": "border-cyan-400/30 bg-cyan-400/10 text-cyan-300",
};

export function ClassBadge({ cls }: { cls: WatermarkClass }) {
  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none tracking-wide ${CLASS_STYLES[cls]}`}
    >
      {cls}
    </span>
  );
}

const REMOVABILITY_META: Record<Removability, { label: string; classes: string }> = {
  clean: {
    label: "surgically removable",
    classes: "border-green-400/30 bg-green-400/10 text-green-300",
  },
  heuristic: {
    label: "removable (heuristic)",
    classes: "border-yellow-400/30 bg-yellow-400/10 text-yellow-300",
  },
  destructive: {
    label: "destructive",
    classes: "border-orange-400/30 bg-orange-400/10 text-orange-300",
  },
  "not-removable": {
    label: "not removable",
    classes: "border-red-400/30 bg-red-400/10 text-red-300",
  },
};

export function RemovabilityBadge({ value }: { value: Removability }) {
  const meta = REMOVABILITY_META[value];
  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none tracking-wide ${meta.classes}`}
    >
      {meta.label}
    </span>
  );
}

const STAGE_STYLES: Record<string, string> = {
  open: "border-(--border-strong) bg-(--panel-strong) text-(--text-dim)",
  objects: "border-(--border-strong) bg-(--panel-strong) text-(--text-dim)",
  decompile: "border-sky-400/25 bg-sky-400/10 text-sky-300",
  remove: "border-rose-400/25 bg-rose-400/10 text-rose-300",
  sanitize: "border-yellow-400/25 bg-yellow-400/10 text-yellow-300",
  embed: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
  burn: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
  splice: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
  attack: "border-orange-400/25 bg-orange-400/10 text-orange-300",
};

export function StageChip({ stage }: { stage: string }) {
  const classes = STAGE_STYLES[stage] ?? "border-(--border-strong) bg-(--panel-strong) text-(--text-dim)";
  return (
    <span
      className={`inline-block shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] leading-none uppercase tracking-widest ${classes}`}
    >
      {stage}
    </span>
  );
}
