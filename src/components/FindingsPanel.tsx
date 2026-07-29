"use client";

import type { AnalysisReport, WatermarkFinding } from "@/domain/watermark/model";
import { ClassBadge, RemovabilityBadge } from "./badges";

interface Mistake {
  title: string;
  line: string;
}

/** The six design mistakes that make a watermark operator-removable. */
const MISTAKES: Mistake[] = [
  {
    title: "Separable operators",
    line: "each tile is a self-contained q … BT … ET … Q block appended to the stream, never interleaved with body text → regex-level excision, zero collateral damage",
  },
  {
    title: "Uniform style",
    line: "same gray, same alpha (ExtGState ca), same 45° matrix on every tile → one signature matches all",
  },
  {
    title: "Deterministic tiling",
    line: "identical string ~20×/page at regular offsets → a repetition census fingerprints the payload without any keyword list",
  },
  {
    title: "Machine-readable payload",
    line: "literal (…) Tj strings → the attacker knows exactly what to match and can verify removal",
  },
  {
    title: "Single layer",
    line: "one content stream, no redundancy → one pass removes 100%",
  },
  {
    title: "No coupling to content",
    line: "tiles float over margin space → removal destroys no information",
  },
];

/** Which mistakes a given finding demonstrably exhibits. */
function mistakesPresent(f: WatermarkFinding): boolean[] {
  if (f.class === "content-stream" && (f.style?.tiledCount ?? 0) > 4) {
    return [true, true, true, true, true, true];
  }
  if (f.class === "annotation" || f.class === "ocg" || f.class === "xobject") {
    // separable operators, single layer, machine-readable payload
    return [true, false, false, true, true, false];
  }
  return [false, false, false, false, false, false];
}

function compactPages(pages: number[]): string {
  const sorted = [...pages].sort((a, b) => a - b);
  const out: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    const cur = sorted[i];
    if (cur !== prev + 1) {
      out.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = cur;
    }
    prev = cur;
  }
  return out.join(", ");
}

export default function FindingsPanel({ report }: { report: AnalysisReport }) {
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="px-1 font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
        findings · {report.watermarks.length} watermark
        {report.watermarks.length === 1 ? "" : "s"} · {report.activeContent.length} active ·{" "}
        {report.hiddenContent.length} hidden
      </div>
      {report.watermarks.length === 0 && (
        <p className="px-1 font-mono text-[11px] text-(--text-faint)">
          no watermark operators recognized — document looks clean.
        </p>
      )}
      {report.watermarks.map((f) => {
        const present = mistakesPresent(f);
        const anyPresent = present.some(Boolean);
        return (
          <div key={f.id} className="rounded-md border border-(--border) bg-(--panel) px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <ClassBadge cls={f.class} />
              <RemovabilityBadge value={f.removability} />
            </div>
            <p className="mt-1.5 text-[12px] leading-snug text-(--text)">{f.summary}</p>
            {f.payload && (
              <p className="mt-1 font-mono text-[11px] text-emerald-300">&ldquo;{f.payload}&rdquo;</p>
            )}
            <p className="mt-1 font-mono text-[10px] text-(--text-faint)">pages {compactPages(f.pages)}</p>

            {anyPresent && (
              <details className="mt-2 rounded border border-(--border) bg-(--input)">
                <summary className="cursor-pointer px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-rose-300/90 select-none hover:text-rose-200">
                  ▾ why this watermark was breakable
                </summary>
                <ol className="flex flex-col gap-2 border-t border-(--border) px-3 py-2.5">
                  {MISTAKES.map((m, i) => (
                    <li key={m.title} className="flex gap-2 text-[11px] leading-snug">
                      <span
                        className={`mt-px shrink-0 font-mono ${
                          present[i] ? "text-rose-300" : "text-(--text-faint)"
                        }`}
                      >
                        {present[i] ? "✗" : "✓"}
                      </span>
                      <span>
                        <span className={present[i] ? "text-(--text)" : "text-(--text-faint)"}>
                          {m.title}
                        </span>
                        {present[i] && (
                          <span className="text-(--text-faint)"> — {m.line}</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}
