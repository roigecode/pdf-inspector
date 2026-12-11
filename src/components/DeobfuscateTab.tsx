"use client";

import { useMemo, useRef, useState } from "react";
import type { StreamEvent } from "@/application/pipelineEvents";
import type {
  AnalysisReport,
  Quad,
  WatermarkFinding,
} from "@/domain/watermark/model";
import { runPipeline, type PipelineCommand } from "@/infrastructure/worker/PipelineWorkerClient";
import { base64ToBytes } from "@/application/base64";
import { downloadBytes, formatBytes } from "@/components/browserFiles";
import { mergeFinding, upsertFeedItem, type FeedItem } from "@/components/decompiler/feedState";
import Dropzone from "./Dropzone";
import PdfViewer from "./PdfViewer";
import DecompilerFeed from "./decompiler/DecompilerFeed";
import VSplitter from "./VSplitter";
import HSplitter from "./HSplitter";
import FindingsPanel from "./FindingsPanel";
import FieldGuide from "./FieldGuide";
import { ClassBadge } from "./badges";

interface LoadedFile {
  name: string;
  bytes: Uint8Array;
}

interface ResultFile {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  stats: Record<string, string | number>;
}

type ViewMode = "original" | "cleaned" | "side";

export default function DeobfuscateTab({
  panelWidth,
  onPanelWidth,
  panelDefaultWidth,
}: {
  panelWidth: number;
  onPanelWidth: (w: number) => void;
  panelDefaultWidth: number;
}) {
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [findings, setFindings] = useState<Record<string, WatermarkFinding>>({});
  const [report, setReport] = useState<AnalysisReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]); // finding ids
  const [sanitize, setSanitize] = useState(true);
  const [result, setResult] = useState<ResultFile | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("original");
  const [findingsH, setFindingsH] = useState(280);

  const runIdRef = useRef(0);
  const seqRef = useRef(0);
  const findingsRef = useRef<Record<string, WatermarkFinding>>({});
  const key = (prefix: string) => `${prefix}:${seqRef.current++}`;

  /** Highlight boxes for the original document, merged across findings. */
  const overlays = useMemo(() => {
    const out: Record<number, Quad[]> = {};
    for (const f of Object.values(findings)) {
      for (const [page, quads] of Object.entries(f.geometry)) {
        const p = Number(page);
        out[p] = [...(out[p] ?? []), ...quads];
      }
    }
    return out;
  }, [findings]);

  function handleEvent(runId: number, e: StreamEvent) {
    if (runId !== runIdRef.current) return;
    switch (e.type) {
      case "status":
        setFeed((f) => [...f, { key: key("st"), kind: "status", stage: e.stage, message: e.message }]);
        break;
      case "document":
        setFeed((f) => [...f, { key: key("doc"), kind: "document", document: e.document }]);
        break;
      case "page":
        setFeed((f) => [
          ...f,
          { key: key("pg"), kind: "page", page: e.page, totalPages: e.totalPages, width: e.width, height: e.height },
        ]);
        break;
      case "trace":
        setFeed((f) => [
          ...f,
          { key: key("tr"), kind: "trace", page: e.page, findingId: e.findingId, ops: e.ops },
        ]);
        break;
      case "watermark": {
        // findingsRef holds the synchronously-merged state so the feed upsert
        // stays out of the findings setState updater.
        const merged = mergeFinding(findingsRef.current[e.finding.id], e.finding);
        findingsRef.current = { ...findingsRef.current, [merged.id]: merged };
        setFindings(findingsRef.current);
        setFeed((f) =>
          upsertFeedItem(f, { key: `wm:${merged.id}`, kind: "watermark", finding: merged }),
        );
        break;
      }
      case "active":
        setFeed((f) => [...f, { key: key("ac"), kind: "active", finding: e.finding }]);
        break;
      case "hidden":
        setFeed((f) => [...f, { key: key("hd"), kind: "hidden", finding: e.finding }]);
        break;
      case "report": {
        setReport(e.report);
        findingsRef.current = Object.fromEntries(e.report.watermarks.map((w) => [w.id, w]));
        setFindings(findingsRef.current);
        // Default-select certain/high-confidence payload findings (medium =
        // probably content, opt-in only) plus the structural classes.
        const defaults = e.report.watermarks
          .filter(
            (w) =>
              w.removability !== "not-removable" &&
              (w.confidence === "certain" || w.confidence === "high" || !w.payload),
          )
          .map((w) => w.id);
        setSelected(defaults);
        break;
      }
      case "removal":
        setFeed((f) => [...f, { key: key("rm"), kind: "removal", summary: e.summary }]);
        break;
      case "attack":
        setFeed((f) => [...f, { key: key("at"), kind: "attack", attack: e.attack }]);
        break;
      case "result": {
        const bytes = base64ToBytes(e.base64);
        setResult({ fileName: e.fileName, mimeType: e.mimeType, bytes, stats: e.stats });
        setViewMode("side");
        setFeed((f) => [...f, { key: key("rs"), kind: "result", fileName: e.fileName, stats: e.stats }]);
        break;
      }
      case "error":
        setFeed((f) => [...f, { key: key("er"), kind: "error", message: e.message }]);
        break;
      case "done":
        break;
    }
  }

  async function run(name: string, bytes: Uint8Array, cmd: PipelineCommand, params: Record<string, unknown>, fresh: boolean) {
    const runId = ++runIdRef.current;
    if (fresh) {
      setFeed([]);
      findingsRef.current = {};
      setFindings({});
      setReport(null);
      setResult(null);
      setViewMode("original");
    }
    setBusy(true);
    try {
      await runPipeline(cmd, { fileName: name, bytes, params }, (e) => handleEvent(runId, e));
    } catch (err) {
      if (runId === runIdRef.current) {
        const message = err instanceof Error ? err.message : String(err);
        setFeed((f) => [...f, { key: key("er"), kind: "error", message }]);
      }
    } finally {
      if (runId === runIdRef.current) setBusy(false);
    }
  }

  const startFile = (name: string, bytes: Uint8Array) => {
    setFile({ name, bytes });
    void run(name, bytes, "decompile", {}, true);
  };

  const onFile = async (f: File) => {
    startFile(f.name, new Uint8Array(await f.arrayBuffer()));
  };

  const onSample = async () => {
    const res = await fetch("/sample-watermarked.pdf", { cache: "no-store" });
    if (!res.ok) return;
    startFile("sample-watermarked.pdf", new Uint8Array(await res.arrayBuffer()));
  };

  const removeWatermarks = () => {
    if (!file || !report) return;
    const chosen = report.watermarks.filter((w) => selected.includes(w.id));
    const classes = [...new Set(chosen.map((w) => w.class))];
    const payloads = chosen.filter((w) => w.payload).map((w) => w.payload!);
    setFeed((f) => [
      ...f,
      { key: key("st"), kind: "status", stage: "remove", message: `── removal run: ${payloads.length} payload(s) ──` },
    ]);
    void run(file.name, file.bytes, "deobfuscate", { classes, sanitize, payloads }, false);
  };

  const selectableFindings = useMemo(() => {
    if (!report) return [];
    return report.watermarks.filter((w) => w.removability !== "not-removable");
  }, [report]);

  if (!file) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-8 overflow-y-auto p-8">
        <Dropzone
          title="Drop a PDF to decompile it"
          subtitle="The file is decompiled operator by operator, live. Watermarks are classified, their payloads extracted, their exact PDF operators shown as evidence."
          onFile={onFile}
          onSample={onSample}
        />
        <div className="w-full max-w-xl">
          <FieldGuide />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      {/* left: page viewer */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-(--border) px-4 py-2">
          <span className="min-w-0 truncate font-mono text-[12px] text-(--text)">{file.name}</span>
          <span className="shrink-0 font-mono text-[10px] text-(--text-faint)">
            {formatBytes(file.bytes.length)}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {result && (
              <div className="flex rounded-md border border-(--border) font-mono text-[10px]">
                {(["original", "cleaned", "side"] as ViewMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setViewMode(m)}
                    className={`px-2.5 py-1 capitalize transition-colors ${
                      viewMode === m
                        ? "bg-(--panel-strong) text-(--text)"
                        : "text-(--text-faint) hover:text-(--text)"
                    }`}
                  >
                    {m === "side" ? "side by side" : m}
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={() => {
                runIdRef.current++;
                setFile(null);
                setFeed([]);
                findingsRef.current = {};
                setFindings({});
                setReport(null);
                setResult(null);
                setBusy(false);
              }}
              className="rounded-md border border-emerald-400/40 bg-emerald-400/15 px-2.5 py-1 font-mono text-[10px] font-medium text-emerald-200 transition-colors hover:bg-emerald-400/25"
            >
              + new file
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-(--viewer)">
          {viewMode === "original" && <PdfViewer bytes={file.bytes} overlays={overlays} />}
          {viewMode === "cleaned" && result && <PdfViewer bytes={result.bytes} />}
          {viewMode === "side" && result && (
            <div className="grid grid-cols-2 gap-px bg-(--border)">
              <div className="min-w-0 bg-(--bg)">
                <p className="border-b border-(--border) px-3 py-1.5 text-center font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
                  original
                </p>
                <PdfViewer bytes={file.bytes} overlays={overlays} />
              </div>
              <div className="min-w-0 bg-(--bg)">
                <p className="border-b border-(--border) px-3 py-1.5 text-center font-mono text-[10px] uppercase tracking-widest text-emerald-400">
                  cleaned
                </p>
                <PdfViewer bytes={result.bytes} />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* right: feed + findings + actions */}
      <VSplitter width={panelWidth} defaultWidth={panelDefaultWidth} onWidth={onPanelWidth} side="right" min={320} max={720} />
      <aside className="flex shrink-0 flex-col border-l border-(--border)" style={{ width: panelWidth }}>
        {result && viewMode !== "original" ? (
          /* focus state: the clean file exists — the only job left is downloading it */
          <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-green-400/40 bg-green-400/10 text-2xl text-green-300">
              ✓
            </div>
            <div>
              <p className="text-[15px] font-medium text-(--text)">clean version ready</p>
              <p className="mt-1 font-mono text-[11px] leading-relaxed text-(--text-faint)">
                {typeof result.stats.removedBlocks === "number" && result.stats.removedBlocks > 0
                  ? `${result.stats.removedBlocks} watermark block(s) removed · `
                  : ""}
                {formatBytes(result.bytes.length)}
              </p>
            </div>
            <button
              onClick={() => downloadBytes(result.fileName, result.bytes, result.mimeType)}
              className="w-full rounded-lg border border-emerald-400/50 bg-emerald-400/20 px-4 py-4 font-mono text-[15px] font-semibold text-emerald-100 transition-colors hover:bg-emerald-400/30"
            >
              ⬇ Download clean PDF
            </button>
            <p className="max-w-xs truncate font-mono text-[10px] text-(--text-faint)" title={result.fileName}>
              {result.fileName}
            </p>
            <button
              onClick={() => setViewMode("original")}
              className="mt-2 font-mono text-[11px] text-(--text-faint) underline-offset-2 hover:text-(--text) hover:underline"
            >
              ← back to analysis
            </button>
          </div>
        ) : (
          <>
            <div className="border-b border-(--border) px-3 py-2">
              <span className="font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
                decompiler feed
              </span>
              {report && !busy && (
                <span className="ml-2 font-mono text-[10px] text-green-400">· analysis complete</span>
              )}
            </div>

            <div className="min-h-0 flex-1">
              <DecompilerFeed
                    items={feed}
                live={busy}
                onDownload={
                  result
                    ? () => downloadBytes(result.fileName, result.bytes, result.mimeType)
                    : undefined
                }
              />
            </div>

            {report && (
              <>
                <HSplitter height={findingsH} defaultHeight={280} onHeight={setFindingsH} anchor="below" min={120} max={640} />
                <div className="overflow-y-auto border-t border-(--border)" style={{ height: findingsH }}>
                  <FindingsPanel report={report} />
                </div>
              </>
            )}

            {report && selectableFindings.length > 0 && (
          <div className="border-t border-(--border) p-3">
            <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
              removal attack
            </p>
            <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto pr-1">
              {selectableFindings.map((w) => (
                <label key={w.id} className="flex cursor-pointer items-start gap-1.5">
                  <input
                    type="checkbox"
                    checked={selected.includes(w.id)}
                    disabled={busy}
                    onChange={(e) =>
                      setSelected((prev) =>
                        e.target.checked ? [...prev, w.id] : prev.filter((c) => c !== w.id),
                      )
                    }
                    className="mt-0.5 h-3.5 w-3.5 accent-rose-500"
                  />
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <ClassBadge cls={w.class} />
                    <span
                      className={`rounded border px-1 py-0.5 font-mono text-[9px] uppercase leading-none ${
                        w.confidence === "certain"
                          ? "border-green-400/40 text-green-300"
                          : w.confidence === "high"
                            ? "border-sky-400/40 text-sky-300"
                            : "border-amber-400/40 text-amber-300"
                      }`}
                    >
                      {w.confidence}
                    </span>
                    <span className="truncate font-mono text-[11px] text-(--text)" title={w.payload ?? w.summary}>
                      {w.payload ?? w.summary}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <label className="mt-2 flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={sanitize}
                disabled={busy}
                onChange={(e) => setSanitize(e.target.checked)}
                className="h-3.5 w-3.5 accent-rose-500"
              />
              <span className="text-[11px] text-(--text-dim)">strip active content (sanitize)</span>
            </label>
            <button
              onClick={removeWatermarks}
              disabled={busy || (selected.length === 0 && !sanitize)}
              className="mt-3 w-full rounded-md border border-rose-400/40 bg-rose-400/15 px-3 py-2 font-mono text-[12px] font-medium text-rose-200 transition-colors hover:bg-rose-400/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? "working…" : "Remove watermarks"}
            </button>
          </div>
        )}

        <div className="border-t border-(--border) p-2">
          <FieldGuide />
        </div>
          </>
        )}
      </aside>
    </div>
  );
}
