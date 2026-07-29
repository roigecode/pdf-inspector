"use client";

import { useRef, useState } from "react";
import type { StreamEvent } from "@/domain/watermark/events";
import type { AttackReport, ObfuscationProfile } from "@/domain/watermark/model";
import { pdfForm, streamNdjson } from "@/lib/ndjson";
import { base64ToBytes, downloadBytes, formatBytes } from "@/lib/download";
import type { FeedItem } from "@/lib/feed";
import Dropzone from "./Dropzone";
import PdfViewer from "./PdfViewer";
import DecompilerFeed from "./DecompilerFeed";
import VSplitter from "./VSplitter";
import HSplitter from "./HSplitter";
import FieldGuide from "./FieldGuide";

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

const PROFILES: Array<{
  id: ObfuscationProfile;
  title: string;
  tag?: string;
  robustness: number;
  copy: string;
}> = [
  {
    id: "raster",
    title: "Maximum — raster burn",
    tag: "recommended",
    robustness: 5,
    copy: "Every page is re-rendered to pixels with the mark composited in — removal now requires inpainting over body text, i.e. destroying the document. Plus steganographic attribution dots that survive print, scan and screenshots. Trade-off: bigger file, text no longer selectable.",
  },
  {
    id: "vector",
    title: "Balanced — vector integrated",
    robustness: 3,
    copy: "Payload is fragmented so no string crosses repetition-census thresholds; tiles are woven through the content stream with per-tile jittered angle/alpha/gray from a recipient-seeded PRNG. Defeats signature and census removal. Residual risk: content-aware diffing or full refry.",
  },
];

export default function ObfuscateTab({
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
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ResultFile | null>(null);
  const [attack, setAttack] = useState<AttackReport | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [configH, setConfigH] = useState(600);

  const [profile, setProfile] = useState<ObfuscationProfile>("raster");
  const [lines, setLines] = useState<string[]>(["", ""]);
  const [recipientId, setRecipientId] = useState("");
  const [opacity, setOpacity] = useState(0.25);
  const [angleDeg, setAngleDeg] = useState(-45);
  const [density, setDensity] = useState(1);

  const runIdRef = useRef(0);
  const seqRef = useRef(0);
  const key = (prefix: string) => `${prefix}:${seqRef.current++}`;

  function handleEvent(runId: number, e: StreamEvent) {
    if (runId !== runIdRef.current) return;
    switch (e.type) {
      case "status":
        setFeed((f) => [...f, { key: key("st"), kind: "status", stage: e.stage, message: e.message }]);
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
      case "attack":
        setAttack(e.attack);
        setFeed((f) => [...f, { key: key("at"), kind: "attack", attack: e.attack }]);
        break;
      case "result": {
        const bytes = base64ToBytes(e.base64);
        setResult({ fileName: e.fileName, mimeType: e.mimeType, bytes, stats: e.stats });
        setShowResult(true);
        setFeed((f) => [...f, { key: key("rs"), kind: "result", fileName: e.fileName, stats: e.stats }]);
        break;
      }
      case "error":
        setFeed((f) => [...f, { key: key("er"), kind: "error", message: e.message }]);
        break;
      default:
        // document / watermark / active / hidden / removal / report / done —
        // not emitted by /api/obfuscate (self-attack runs silently server-side)
        break;
    }
  }

  const startFile = (name: string, bytes: Uint8Array) => {
    runIdRef.current++;
    setFile({ name, bytes });
    setFeed([]);
    setResult(null);
    setAttack(null);
    setShowResult(false);
    setBusy(false);
  };

  const onFile = async (f: File) => {
    startFile(f.name, new Uint8Array(await f.arrayBuffer()));
  };

  const onSample = async () => {
    const res = await fetch("/sample-watermarked.pdf", { cache: "no-store" });
    if (!res.ok) return;
    startFile("sample-watermarked.pdf", new Uint8Array(await res.arrayBuffer()));
  };

  const embed = async () => {
    if (!file) return;
    const runId = ++runIdRef.current;
    setFeed([]);
    setResult(null);
    setBusy(true);
    const payloadLines = lines.map((l) => l.trim()).filter(Boolean);
    const spec = {
      profile,
      lines: payloadLines,
      recipientId: recipientId.trim() || payloadLines[0] || "unknown",
      opacity,
      angleDeg,
      density,
    };
    try {
      await streamNdjson("/api/obfuscate", pdfForm(file.name, file.bytes, { spec }), (e) =>
        handleEvent(runId, e),
      );
    } catch (err) {
      if (runId === runIdRef.current) {
        const message = err instanceof Error ? err.message : String(err);
        setFeed((f) => [...f, { key: key("er"), kind: "error", message }]);
      }
    } finally {
      if (runId === runIdRef.current) setBusy(false);
    }
  };

  if (!file) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-8 overflow-y-auto p-8">
        <Dropzone
          title="Drop a CLEAN PDF to watermark it"
          subtitle="Embed a removal-resistant watermark, then watch the lab attack its own work: our decompiler and remover run against the result to prove the mark survives."
          onFile={onFile}
          onSample={onSample}
        />
        <div className="w-full max-w-xl">
          <FieldGuide />
        </div>
      </div>
    );
  }

  const canEmbed = !busy && lines.some((l) => l.trim() !== "");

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
                {[
                  { id: false, label: "original" },
                  { id: true, label: "watermarked" },
                ].map((m) => (
                  <button
                    key={m.label}
                    onClick={() => setShowResult(m.id)}
                    className={`px-2.5 py-1 transition-colors ${
                      showResult === m.id
                        ? "bg-(--panel-strong) text-(--text)"
                        : "text-(--text-faint) hover:text-(--text)"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={() => {
                runIdRef.current++;
                setFile(null);
                setFeed([]);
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
          {showResult && result ? (
            <PdfViewer bytes={result.bytes} />
          ) : (
            <PdfViewer bytes={file.bytes} />
          )}
        </div>
      </section>

      {/* right: config + feed */}
      <VSplitter width={panelWidth} defaultWidth={panelDefaultWidth} onWidth={onPanelWidth} side="right" min={320} max={720} />
      <aside className="flex shrink-0 flex-col border-l border-(--border)" style={{ width: panelWidth }}>
        {showResult && result && !busy ? (
          <DonePanel
            result={result}
            attack={attack}
            profile={profile}
            onDownload={() => downloadBytes(result.fileName, result.bytes, result.mimeType)}
            onBack={() => setShowResult(false)}
          />
        ) : (
          <>
        <div key={file.name} className="overflow-y-auto border-b border-(--border) p-3" style={{ height: configH }}>
          <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
            watermark profile
          </p>
          <div className="flex flex-col gap-2">
            {PROFILES.map((p) => (
              <label
                key={p.id}
                className={`cursor-pointer rounded-md border px-3 py-2.5 transition-colors ${
                  profile === p.id
                    ? "border-emerald-400/40 bg-emerald-400/[0.06]"
                    : "border-(--border) bg-(--panel) hover:border-(--border-strong)"
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="profile"
                    checked={profile === p.id}
                    onChange={() => setProfile(p.id)}
                    className="h-3.5 w-3.5 accent-emerald-500"
                  />
                  <span className="text-[12.5px] font-medium text-(--text)">{p.title}</span>
                  {p.tag && (
                    <span className="rounded border border-emerald-400/40 bg-emerald-400/15 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-emerald-300">
                      {p.tag}
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-0.5" title={`robustness ${p.robustness}/5`}>
                    {Array.from({ length: 5 }, (_, i) => (
                      <span
                        key={i}
                        className={`h-1.5 w-1.5 rounded-full ${
                          i < p.robustness ? "bg-emerald-400" : "bg-(--text-faint)"
                        }`}
                      />
                    ))}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-(--text-faint)">{p.copy}</p>
              </label>
            ))}
          </div>

          <p className="mt-4 mb-2 font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
            payload — visible lines (any text)
          </p>
          <div className="flex flex-col gap-2">
            {lines.map((line, i) => (
              <div key={i} className="neon-border flex items-center gap-1.5">
                <input
                  value={line}
                  onChange={(e) =>
                    setLines((prev) => prev.map((l, j) => (j === i ? e.target.value : l)))
                  }
                  placeholder={`watermark line ${i + 1} — name, email, order id…`}
                  className="min-w-0 flex-1 rounded-md border border-(--border) bg-(--input) px-2.5 py-1.5 font-mono text-[12px] text-(--text) placeholder:text-(--text-faint) focus:border-(--border-strong) focus:outline-none"
                />
                {lines.length > 1 && (
                  <button
                    onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}
                    title="remove line"
                    className="shrink-0 rounded-md border border-(--border) px-2 py-1.5 font-mono text-[11px] text-(--text-faint) hover:border-(--border-strong) hover:text-(--text)"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
            {lines.length < 4 && (
              <button
                onClick={() => setLines((prev) => [...prev, ""])}
                className="self-start rounded-md border border-(--border) px-2.5 py-1 font-mono text-[11px] text-(--text-faint) hover:border-(--border-strong) hover:text-(--text)"
              >
                + add line
              </button>
            )}
            <input
              value={recipientId}
              onChange={(e) => setRecipientId(e.target.value)}
              placeholder="recipient id for the stego layer (defaults to line 1)"
              className="rounded-md border border-(--border) bg-(--input) px-2.5 py-1.5 font-mono text-[12px] text-(--text) placeholder:text-(--text-faint) focus:border-(--border-strong) focus:outline-none"
            />
          </div>

          <div className="mt-4 flex flex-col gap-3">
            <Slider
              label="opacity"
              value={opacity}
              min={0.05}
              max={0.5}
              step={0.01}
              format={(v) => v.toFixed(2)}
              onChange={setOpacity}
            />
            <Slider
              label="angle"
              value={angleDeg}
              min={-80}
              max={80}
              step={1}
              format={(v) => `${v}°`}
              onChange={setAngleDeg}
            />
            <Slider
              label="density"
              value={density}
              min={0.5}
              max={2}
              step={0.1}
              format={(v) => `${v.toFixed(1)}×`}
              onChange={setDensity}
            />
          </div>
        </div>

        <HSplitter height={configH} defaultHeight={600} onHeight={setConfigH} anchor="above" min={180} max={720} />

        {/* action block — pinned, always visible (never below the scroll fold) */}
        <div className="border-b border-(--border) p-3">
          <button
            onClick={embed}
            disabled={!canEmbed}
            className="w-full rounded-md border border-emerald-400/40 bg-emerald-400/15 px-3 py-2 font-mono text-[12px] font-medium text-emerald-200 transition-colors hover:bg-emerald-400/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "embedding…" : "Embed watermark"}
          </button>
          {!canEmbed && !busy && (
            <p className="mt-2 rounded-md border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-1.5 font-mono text-[11px] text-amber-500">
              add at least one watermark line above to continue
            </p>
          )}
          <p className="mt-2 text-[10.5px] leading-relaxed text-(--text-faint)">
            Absolute non-removability is impossible (analog hole, OCR re-typeset). The guarantee:
            removal requires destroying or re-authoring the document, and surviving copies stay
            attributable.
          </p>
        </div>

        <div className="border-b border-(--border) px-3 py-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
            embed / self-attack feed
          </span>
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
        <div className="border-t border-(--border) p-2">
          <FieldGuide />
        </div>
          </>
        )}
      </aside>
    </div>
  );
}

/** Focus state after embedding: 6-step process path + download + attack summary. */
function DonePanel({
  result,
  attack,
  profile,
  onDownload,
  onBack,
}: {
  result: ResultFile;
  attack: AttackReport | null;
  profile: ObfuscationProfile;
  onDownload: () => void;
  onBack: () => void;
}) {
  const outcomeColor = (o?: string) =>
    o === "verified" || o === "resisted"
      ? "border-green-400/50 bg-green-400/15 text-green-300"
      : o === "defeated"
        ? "border-red-400/50 bg-red-400/15 text-red-300"
        : "border-amber-400/50 bg-amber-400/15 text-amber-300";
  const steps: Array<{ title: string; detail: string; outcome?: string }> = [
    {
      title: "embed",
      detail: `mark embedded — ${profile === "raster" ? "raster burn (pixels)" : "vector weave (operators)"}`,
      outcome: "verified",
    },
    ...(attack?.attempts.map((a) => ({
      title: a.name,
      detail: a.detail,
      outcome: a.outcome,
    })) ?? []),
    {
      title: "output ready",
      detail: `${result.fileName} · ${formatBytes(result.bytes.length)}`,
      outcome: "verified",
    },
  ];

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
      <div className="text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-green-400/40 bg-green-400/10 text-xl text-green-300">
          ✓
        </div>
        <p className="mt-2 text-[15px] font-medium text-(--text)">watermark embedded</p>
        <p className="font-mono text-[10px] text-(--text-faint)">
          {attack?.survived ? "survived all self-attacks" : "self-attack found weaknesses — review"}
        </p>
      </div>

      {/* vertical 6-step path */}
      <div className="relative ml-2 flex flex-col">
        <div className="absolute top-2 bottom-2 left-[13px] w-px bg-(--border-strong)" />
        {steps.map((s, i) => (
          <div key={i} className="relative flex items-start gap-3 pb-3 last:pb-0">
            <span
              className={`z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] ${outcomeColor(s.outcome)}`}
            >
              {i + 1}
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="font-mono text-[11px] font-medium text-(--text)">
                {s.title}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-(--text-faint)">{s.detail}</p>
            </div>
          </div>
        ))}
      </div>

      <button
        onClick={onDownload}
        className="w-full rounded-lg border border-emerald-400/50 bg-emerald-400/20 px-4 py-4 font-mono text-[15px] font-semibold text-emerald-100 transition-colors hover:bg-emerald-400/30"
      >
        ⬇ Download watermarked PDF
      </button>

      {attack && (
        <div className="rounded-md border border-(--border) bg-(--panel) px-3 py-2.5">
          <p className="mb-1.5 font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
            self-attack summary
          </p>
          <div className="flex flex-col gap-1">
            {attack.attempts.map((a, i) => (
              <div key={i} className="flex items-center gap-2 font-mono text-[10.5px]">
                <span className={`rounded border px-1 py-0.5 text-[9px] uppercase leading-none ${outcomeColor(a.outcome)}`}>
                  {a.outcome}
                </span>
                <span className="truncate text-(--text-dim)">{a.name}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 border-t border-(--border) pt-1.5 text-[10.5px] leading-relaxed text-(--text-faint)">
            {attack.verdict}
          </p>
        </div>
      )}

      <button
        onClick={onBack}
        className="self-center font-mono text-[11px] text-(--text-faint) underline-offset-2 hover:text-(--text) hover:underline"
      >
        ← back to config
      </button>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center gap-3">
      <span className="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
        {label}
      </span>
      <input
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-w-0 flex-1"
      />
      <span className="w-12 shrink-0 text-right font-mono text-[11px] text-(--text)">
        {format(value)}
      </span>
    </label>
  );
}
