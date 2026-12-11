"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { Quad } from "@/domain/watermark/model";
import { openPdf } from "@/infrastructure/pdf/PdfJsViewerDocument";

/**
 * Renders every page of a local PDF (Uint8Array) to canvas and optionally
 * draws watermark highlight boxes over it. Used for original, cleaned and
 * obfuscated documents alike.
 */
export default function PdfViewer({
  bytes,
  overlays,
}: {
  bytes: Uint8Array;
  /** page number (1-based) -> highlight quads in PDF user units (y-up). */
  overlays?: Record<number, Quad[]>;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [columnWidth, setColumnWidth] = useState(0);

  // Reset viewer state when a new document arrives (React-endorsed
  // adjust-state-during-render, keeps the effect free of sync setState).
  const [prevBytes, setPrevBytes] = useState(bytes);
  if (prevBytes !== bytes) {
    setPrevBytes(bytes);
    setDoc(null);
    setError(null);
  }

  useEffect(() => {
    let cancelled = false;
    let close: (() => Promise<void>) | null = null;
    openPdf(bytes)
      .then(({ doc, close: c }) => {
        if (cancelled) {
          void c();
          return;
        }
        close = c;
        setDoc(doc);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      void close?.();
    };
  }, [bytes]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setColumnWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (error) {
    return (
      <div className="p-6 font-mono text-xs text-red-300">render failed: {error}</div>
    );
  }

  return (
    <div ref={containerRef} className="flex w-full flex-col items-center gap-6 p-6">
      {!doc && (
        <div className="flex w-full max-w-[720px] flex-col gap-6">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="aspect-[1/1.29] w-full animate-pulse rounded border border-(--border) bg-(--panel)"
            />
          ))}
        </div>
      )}
      {doc && columnWidth > 0 && (
        <div className="flex w-full max-w-[720px] flex-col items-stretch gap-6">
          {Array.from({ length: doc.numPages }, (_, i) => i + 1).map((pageNo) => (
            <PdfPageView
              key={pageNo}
              doc={doc}
              pageNo={pageNo}
              width={Math.min(columnWidth - 48, 720)}
              quads={overlays?.[pageNo]}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PdfPageView({
  doc,
  pageNo,
  width,
  quads,
}: {
  doc: PDFDocumentProxy;
  pageNo: number;
  width: number;
  quads?: Quad[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // s = css px per PDF user unit; H = page height in user units
  const [geo, setGeo] = useState<{ cssH: number; s: number; H: number } | null>(null);

  useEffect(() => {
    if (width <= 0) return;
    let cancelled = false;
    let task: RenderTask | null = null;

    (async () => {
      const page = await doc.getPage(pageNo);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const s = width / base.width;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: s * dpr });
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${Math.floor(base.height * s)}px`;
      setGeo({ cssH: base.height * s, s, H: base.height });
      task = page.render({ canvas, viewport });
      try {
        await task.promise;
      } catch (e) {
        if ((e as Error)?.name !== "RenderingCancelledException" && !cancelled) {
          console.error(`page ${pageNo} render failed`, e);
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        /* already finished */
      }
    };
  }, [doc, pageNo, width]);

  return (
    <figure className="w-full">
      <div
        className="relative overflow-hidden rounded border border-(--border) bg-white shadow-(--page-shadow)"
        style={{ width, height: geo?.cssH ?? width * 1.29 }}
      >
        <canvas ref={canvasRef} className="block" />
        {geo &&
          quads?.map((q, i) => (
            <div
              key={i}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                transform: `translate(${q.x * geo.s}px, ${(geo.H - q.y) * geo.s}px) rotate(${-q.angleDeg}deg)`,
                transformOrigin: "0 0",
              }}
            >
              <div
                className="watermark-highlight"
                style={{
                  position: "absolute",
                  left: 0,
                  top: -q.h * geo.s,
                  width: q.w * geo.s,
                  height: q.h * geo.s,
                }}
              />
            </div>
          ))}
      </div>
      <figcaption className="mt-1.5 text-right font-mono text-[10px] text-(--text-faint)">
        p. {pageNo}
      </figcaption>
    </figure>
  );
}
