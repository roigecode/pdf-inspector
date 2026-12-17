"use client";

import { useEffect, useRef, useState } from "react";
import type { AnalysisReport } from "@/domain/watermark/model";
import { runPipeline } from "@/infrastructure/worker/PipelineWorkerClient";
import Blueprint from "./blueprint/Blueprint";

export default function Dropzone({ title, sample, onFile, onSample }: {
  title: string;
  sample: string;
  onFile: (file: File) => void;
  onSample: (name: string, bytes: Uint8Array) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [demo, setDemo] = useState<{report: AnalysisReport; bytes: Uint8Array}>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const res = await fetch("/" + sample, { signal: controller.signal });
      if (!res.ok) throw new Error("Sample unavailable");
      const bytes = new Uint8Array(await res.arrayBuffer());
      await runPipeline("decompile", {fileName: sample, bytes}, e => {
        if (controller.signal.aborted) return;
        if (e.type === "report") setDemo({report: e.report, bytes});
        if (e.type === "error") setError(e.message);
      });
    }
    void load().catch(e => { if (!controller.signal.aborted) setError(String(e)); });
    return () => controller.abort();
  }, [sample]);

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
    <button disabled={!demo} onClick={() => demo && onSample(sample, demo.bytes)}>Load sample file</button>
    <span>{title} · Local only</span>
  </div>;

  return <div className="drop-area"
    onDragOver={e => { e.preventDefault(); setDragOver(true); }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false); }}
    onDrop={e => { e.preventDefault(); setDragOver(false); const file = e.dataTransfer.files?.[0]; if (file) onFile(file); }}>
    {dragOver && <div className="drag-shade">{title}</div>}
    <Blueprint report={demo?.report} bytes={demo?.bytes} error={error} actions={actions}/>
  </div>;
}
