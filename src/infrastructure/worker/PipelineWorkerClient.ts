"use client";

import type { StreamEvent } from "@/application/pipelineEvents";
import type { PipelineCommand, PipelineMessage, PipelineRequest } from "@/workers/pipeline.worker";

export type { PipelineCommand };

interface Run {
  onEvent: (e: StreamEvent) => void;
  resolve: () => void;
  reject: (err: Error) => void;
}

/**
 * Lazy singleton for the pipeline worker. One worker serves every tab —
 * runs are cheap to interleave (events carry their run id) and a second
 * worker would just double peak memory on raster jobs.
 */
let worker: Worker | null = null;
let nextId = 1;
const runs = new Map<number, Run>();

function pipelineWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("../../workers/pipeline.worker.ts", import.meta.url));
    worker.onmessage = (msg: MessageEvent<PipelineMessage>) => {
      const run = runs.get(msg.data.id);
      if (!run) return;
      run.onEvent(msg.data.event);
      if (msg.data.event.type === "done") {
        runs.delete(msg.data.id);
        run.resolve();
      }
    };
    worker.onerror = (e) => {
      // Worker-level failure (wasm OOM, syntax error, …): reject every run in
      // flight and respawn on the next one.
      const err = new Error(e.message || "pipeline worker crashed");
      for (const run of runs.values()) run.reject(err);
      runs.clear();
      worker = null;
    };
  }
  return worker;
}

/**
 * Run a pipeline command in the web worker — the client-side replacement for
 * the old POST + NDJSON transport. Events stream through onEvent in the same
 * order the server delivered them; resolves on the terminal "done" event,
 * rejects only if the worker itself dies.
 */
export function runPipeline(
  cmd: PipelineCommand,
  args: { fileName: string; bytes: Uint8Array; params?: Record<string, unknown> },
  onEvent: (e: StreamEvent) => void,
): Promise<void> {
  const w = pipelineWorker();
  const id = nextId++;
  // Transfer a private copy — postMessage transfer detaches the buffer.
  const pdf = args.bytes.slice().buffer;
  return new Promise<void>((resolve, reject) => {
    runs.set(id, { onEvent, resolve, reject });
    const request: PipelineRequest = { id, cmd, fileName: args.fileName, params: args.params ?? {}, pdf };
    w.postMessage(request, [pdf]);
  });
}
