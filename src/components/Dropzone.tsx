"use client";

import { useEffect, useRef, useState } from "react";
import type { AnalysisReport } from "@/domain/watermark/model";
import { runPipeline } from "@/infrastructure/worker/PipelineWorkerClient";
import Blueprint from "./blueprint/Blueprint";
import type { Comparison } from "./blueprint/layers";

const markedName = "print-run-draft.pdf";
const cleanName = "print-run.pdf";

export default function Dropzone({ title, sample, onFile, onSample }: {
  title: string;
  sample: "clean" | "marked";
  onFile: (file: File) => void;
  onSample: (name: string, bytes: Uint8Array, comparison?: Comparison) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [demo, setDemo] = useState<{report: AnalysisReport; bytes: Uint8Array; clean: Uint8Array}>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function read(name: string) {
      const res = await fetch("/" + name, { signal: controller.signal });
      if (!res.ok) throw new Error("Sample unavailable");
      return new Uint8Array(await res.arrayBuffer());
    }
    async function load() {
      const [bytes, clean] = await Promise.all([read(markedName), read(cleanName)]);
      if (controller.signal.aborted) return;
      await runPipeline("decompile", {fileName: markedName, bytes}, e => {
        if (controller.signal.aborted) return;
        if (e.type === "report") setDemo({report: e.report, bytes, clean});
        if (e.type === "error") setError(e.message);
      });
    }
    void load().catch(e => { if (!controller.signal.aborted) setError(String(e)); });
    return () => controller.abort();
  }, []);

  const comparison: Comparison | undefined = demo && {kind: "sample", bytes: demo.clean, fileName: cleanName};
  const actions = <div className="file-actions">
    <div role="button" className="file-open" tabIndex={0} aria-label={title}
      onKeyDown={e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inputRef.current?.click(); }
      }}
      onClick={() => inputRef.current?.click()}>
      <svg viewBox="0 0 24 24" width="21" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M12 16V3m-6 6 6-6 6 6M3 14v7h18v-7"/>
      </svg>
      Open PDF
      <span className="sr-only">{title}</span>
      <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="hidden"
        onChange={e => {const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = "";}}/>
    </div>
    <button disabled={!demo} onClick={() => demo && (sample === "clean"
      ? onSample(cleanName, demo.clean)
      : onSample(markedName, demo.bytes, comparison))}>Load sample file</button>
    <span>{title} · Local only</span>
  </div>;

  return <div className="drop-area"
    onDragOver={e => { e.preventDefault(); setDragOver(true); }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false); }}
    onDrop={e => { e.preventDefault(); setDragOver(false); const file = e.dataTransfer.files?.[0]; if (file) onFile(file); }}>
    {dragOver && <div className="drag-shade">{title}</div>}
    <Blueprint report={demo?.report} bytes={demo?.bytes} error={error} actions={actions}
      comparison={comparison}
      startOnClean={sample === "clean"}/>
  </div>;
}
