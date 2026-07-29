"use client";

import { useEffect, useRef } from "react";
import type {
  ActiveContentFinding,
  AttackReport,
  DocumentInfo,
  HiddenContentFinding,
  OperatorTrace,
  RemovalSummary,
  WatermarkFinding,
} from "@/domain/watermark/model";
import type { FeedItem } from "@/lib/feed";
import { formatBytes } from "@/lib/download";
import { ClassBadge, RemovabilityBadge, StageChip } from "./badges";

/**
 * The live decompiler feed — one row per streamed event, auto-scrolling like
 * a terminal. Trace blocks are rendered disassembler-style.
 */
export default function DecompilerFeed({
  items,
  live,
  onDownload,
  emptyHint,
}: {
  items: FeedItem[];
  live: boolean;
  onDownload?: () => void;
  emptyHint?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [items, live]);

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="flex h-full flex-col gap-2 overflow-y-auto p-3"
    >
      {items.length === 0 && (
        <p className="px-1 py-2 font-mono text-[11px] text-(--text-faint)">
          {emptyHint ?? "awaiting input stream…"}
        </p>
      )}
      {items.map((item) => (
        <FeedRow key={item.key} item={item} onDownload={onDownload} />
      ))}
      {live && (
        <div className="px-1 py-1 font-mono text-[11px] text-emerald-300">
          <span className="feed-cursor">▊</span>
        </div>
      )}
    </div>
  );
}

function FeedRow({ item, onDownload }: { item: FeedItem; onDownload?: () => void }) {
  switch (item.kind) {
    case "status":
      return (
        <div className="flex items-baseline gap-2 px-1 py-0.5">
          <StageChip stage={item.stage} />
          <span className="text-[12px] leading-snug text-(--text-dim)">{item.message}</span>
        </div>
      );
    case "document":
      return <DocumentCard document={item.document} />;
    case "page":
      return (
        <div className="flex items-center gap-2 px-1 py-1">
          <div className="h-px flex-1 bg-(--border)" />
          <span className="font-mono text-[10px] tracking-wide text-(--text-faint)">
            page {item.page}/{item.totalPages} · {item.width}×{item.height} pt
          </span>
          <div className="h-px flex-1 bg-(--border)" />
        </div>
      );
    case "trace":
      return <TraceBlock page={item.page} findingId={item.findingId} ops={item.ops} />;
    case "watermark":
      return <WatermarkCard finding={item.finding} />;
    case "active":
      return <ActiveRow finding={item.finding} />;
    case "hidden":
      return <HiddenRow finding={item.finding} />;
    case "removal":
      return <RemovalCard summary={item.summary} />;
    case "attack":
      return <AttackCard attack={item.attack} />;
    case "result":
      return <ResultCard fileName={item.fileName} stats={item.stats} onDownload={onDownload} />;
    case "error":
      return (
        <div className="rounded-md border border-red-400/40 bg-red-400/10 px-3 py-2 font-mono text-[12px] text-red-300">
          error: {item.message}
        </div>
      );
  }
}

function DocumentCard({ document: d }: { document: DocumentInfo }) {
  const rows: Array<[string, string]> = [
    ["name", d.fileName],
    ["size", formatBytes(d.sizeBytes)],
    ["pages", String(d.pages)],
    ["pdf", d.pdfVersion],
    ...(d.producer ? ([["producer", d.producer]] as Array<[string, string]>) : []),
    ...(d.creator ? ([["creator", d.creator]] as Array<[string, string]>) : []),
    ["encrypted", d.encrypted ? "yes" : "no"],
    ["ocg layers", String(d.ocgLayers)],
  ];
  return (
    <div className="rounded-md border border-(--border) bg-(--panel) px-3 py-2">
      <div className="mb-1.5 font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
        document
      </div>
      <dl className="grid grid-cols-[86px_1fr] gap-x-2 gap-y-0.5 font-mono text-[11px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-(--text-faint)">{k}</dt>
            <dd className="truncate text-(--text)" title={v}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      {d.incrementalUpdates && (
        <div className="mt-2 rounded border border-amber-400/30 bg-amber-400/10 px-2 py-1 font-mono text-[11px] text-amber-300">
          ⚠ incremental updates detected — earlier revisions recoverable ({d.eofMarkers} EOF
          markers)
        </div>
      )}
    </div>
  );
}

function TraceBlock({
  page,
  findingId,
  ops,
}: {
  page: number;
  findingId: string;
  ops: OperatorTrace[];
}) {
  return (
    <details
      open
      className="rounded-md border border-(--border) bg-(--input)"
    >
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-(--text-faint) select-none hover:text-(--text)">
        <span className="text-[8px]">▼</span>
        operator trace · page {page}
        <span className="normal-case text-(--text-faint)">({findingId})</span>
      </summary>
      <div className="overflow-x-auto border-t border-(--border) px-3 py-2">
        <pre className="font-mono text-[11px] leading-relaxed">
          {ops.map((op) => (
            <div key={op.index} className="whitespace-pre">
              <span className="text-(--text-faint)">[{String(op.index).padStart(4, "0")}]</span>{" "}
              <span className="text-sky-300">{op.name}</span>{" "}
              <span className="text-(--text-dim)">{op.args}</span>
            </div>
          ))}
        </pre>
      </div>
    </details>
  );
}

function compactPages(pages: number[]): string {
  if (pages.length === 0) return "—";
  const sorted = [...pages].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    const cur = sorted[i];
    if (cur !== prev + 1) {
      ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = cur;
    }
    prev = cur;
  }
  return ranges.join(", ");
}

function WatermarkCard({ finding: f }: { finding: WatermarkFinding }) {
  const styleChips: string[] = [];
  if (f.style?.rotationDeg !== undefined) styleChips.push(`${f.style.rotationDeg}°`);
  if (f.style?.color) styleChips.push(f.style.color);
  if (f.style?.alpha !== undefined) styleChips.push(`α ${f.style.alpha.toFixed(2)}`);
  if (f.style?.fontSize !== undefined) styleChips.push(`${f.style.fontSize}pt`);
  if (f.style?.tiledCount !== undefined) styleChips.push(`×${f.style.tiledCount}/page`);

  return (
    <div className="rounded-md border border-rose-400/25 bg-rose-400/[0.05] px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <ClassBadge cls={f.class} />
        <RemovabilityBadge value={f.removability} />
        <span className="ml-auto font-mono text-[9px] uppercase tracking-widest text-(--text-faint)">
          {f.confidence}
        </span>
      </div>
      <p className="mt-1.5 text-[12.5px] leading-snug text-(--text)">{f.summary}</p>
      {f.payload && (
        <p className="mt-1 font-mono text-[12px] text-emerald-300">
          &ldquo;{f.payload}&rdquo;
        </p>
      )}
      {styleChips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {styleChips.map((c) => (
            <span
              key={c}
              className="rounded border border-(--border) bg-(--panel) px-1.5 py-0.5 font-mono text-[10px] text-(--text-dim)"
            >
              {c}
            </span>
          ))}
        </div>
      )}
      <p className="mt-1.5 font-mono text-[10px] text-(--text-faint)">
        pages {compactPages(f.pages)} · {f.detail}
      </p>
    </div>
  );
}

function ActiveRow({ finding: f }: { finding: ActiveContentFinding }) {
  return (
    <div className="rounded-md border border-amber-400/30 bg-amber-400/[0.07] px-3 py-1.5">
      <span className="font-mono text-[11px] text-amber-300">
        ⚠ active content · {f.key} @ {f.where}
        {f.count !== undefined ? ` ×${f.count}` : ""}
      </span>
      {f.detail && <p className="mt-0.5 text-[11px] text-(--text-faint)">{f.detail}</p>}
    </div>
  );
}

function HiddenRow({ finding: f }: { finding: HiddenContentFinding }) {
  return (
    <div className="rounded-md border border-red-400/30 bg-red-400/[0.07] px-3 py-1.5">
      <span className="font-mono text-[11px] text-red-300">
        ⛔ hidden · {f.type} ·{" "}
        {f.pages === "document-level" ? "document-level" : `pages ${compactPages(f.pages)}`}
      </span>
      <p className="mt-0.5 text-[11px] text-(--text-faint)">{f.detail}</p>
    </div>
  );
}

function RemovalCard({ summary }: { summary: RemovalSummary }) {
  const perClass = Object.entries(summary.perClass).filter(([, n]) => (n ?? 0) > 0);
  const sanitized = Object.entries(summary.sanitized).filter(([, n]) => n > 0);
  return (
    <div className="rounded-md border border-green-400/30 bg-green-400/[0.06] px-3 py-2">
      <div className="font-mono text-[10px] uppercase tracking-widest text-green-300">
        removal complete
      </div>
      {perClass.length > 0 && (
        <p className="mt-1 font-mono text-[11px] text-(--text)">
          blocks removed:{" "}
          {perClass.map(([cls, n]) => `${cls} ×${n}`).join(" · ")}
        </p>
      )}
      {summary.removedPayloads.length > 0 && (
        <p className="mt-1 font-mono text-[11px] text-(--text)">
          payloads stripped:{" "}
          {summary.removedPayloads.map((p) => (
            <span key={p} className="text-emerald-300">
              &ldquo;{p}&rdquo;{" "}
            </span>
          ))}
        </p>
      )}
      {sanitized.length > 0 && (
        <p className="mt-1 font-mono text-[11px] text-(--text)">
          sanitized: {sanitized.map(([k, n]) => `${k} ×${n}`).join(" · ")}
        </p>
      )}
      {perClass.length === 0 && summary.removedPayloads.length === 0 && sanitized.length === 0 && (
        <p className="mt-1 font-mono text-[11px] text-(--text-faint)">nothing matched the attack.</p>
      )}
    </div>
  );
}

function AttackCard({ attack }: { attack: AttackReport }) {
  const outcomeStyle: Record<string, string> = {
    resisted: "border-green-400/40 bg-green-400/15 text-green-300",
    verified: "border-emerald-400/40 bg-emerald-400/15 text-emerald-300",
    partial: "border-amber-400/40 bg-amber-400/15 text-amber-300",
    defeated: "border-red-400/40 bg-red-400/15 text-red-300",
  };
  return (
    <div
      className={`rounded-md border px-3 py-2 ${
        attack.survived
          ? "border-green-400/30 bg-green-400/[0.06]"
          : "border-red-400/40 bg-red-400/[0.08]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] uppercase tracking-widest text-(--text-dim)">
          self-attack report
        </span>
        <span
          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none ${
            attack.survived
              ? "border-green-400/40 bg-green-400/15 text-green-300"
              : "border-red-400/40 bg-red-400/15 text-red-300"
          }`}
        >
          {attack.survived ? "✓ survived all attacks" : "✗ defeated"}
        </span>
      </div>

      <div className="mt-2">
        <p className="font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
          our decompiler detected
        </p>
        {attack.detected.length === 0 ? (
          <p className="mt-1 font-mono text-[11px] text-(--text-faint)">nothing — mark is invisible to us</p>
        ) : (
          <div className="mt-1 flex flex-col gap-1">
            {attack.detected.map((d, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1.5">
                <ClassBadge cls={d.class} />
                <RemovabilityBadge value={d.removability} />
                <span className="text-[11px] text-(--text-dim)">{d.summary}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-2.5">
        <p className="font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
          attack battery — 4 independent families
        </p>
        <div className="mt-1 flex flex-col gap-1.5">
          {attack.attempts.map((a, i) => (
            <div key={i} className="rounded border border-(--border) bg-(--input) px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase leading-none ${outcomeStyle[a.outcome]}`}
                >
                  {a.outcome}
                </span>
                <span className="font-mono text-[11px] text-(--text)">{a.name}</span>
              </div>
              <p className="mt-1 text-[10.5px] leading-relaxed text-(--text-faint)">{a.detail}</p>
            </div>
          ))}
        </div>
      </div>

      <p className="mt-2 border-t border-(--border) pt-2 text-[11.5px] leading-relaxed text-(--text-dim)">
        {attack.verdict}
      </p>
    </div>
  );
}

function ResultCard({
  fileName,
  stats,
  onDownload,
}: {
  fileName: string;
  stats: Record<string, string | number>;
  onDownload?: () => void;
}) {
  return (
    <div className="rounded-md border border-emerald-400/30 bg-emerald-400/[0.06] px-3 py-2.5">
      <div className="font-mono text-[10px] uppercase tracking-widest text-emerald-300">
        output ready
      </div>
      <p className="mt-1 truncate font-mono text-[12px] text-(--text)" title={fileName}>
        {fileName}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {Object.entries(stats).map(([k, v]) => (
          <span
            key={k}
            className="rounded border border-(--border) bg-(--panel) px-1.5 py-0.5 font-mono text-[10px] text-(--text-dim)"
          >
            {k}: {typeof v === "number" && k.toLowerCase().includes("bytes") ? formatBytes(v) : String(v)}
          </span>
        ))}
      </div>
      {onDownload && (
        <button
          onClick={onDownload}
          className="mt-2.5 w-full rounded-md border border-emerald-400/40 bg-emerald-400/15 px-3 py-2 font-mono text-[12px] font-medium text-emerald-200 transition-colors hover:bg-emerald-400/25"
        >
          ⬇ download {fileName}
        </button>
      )}
    </div>
  );
}
