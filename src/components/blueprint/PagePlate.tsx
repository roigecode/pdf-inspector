import { useEffect, useState } from "react";
import { openPdf } from "@/infrastructure/pdf/PdfJsViewerDocument";
import type { WatermarkFinding } from "@/domain/watermark/model";

interface Preview {
  url: string;
  width: number;
  height: number;
  matrix: number[];
}

export default function PagePlate({ bytes, pageNo, findings }: {
  bytes: Uint8Array; pageNo: number; findings: WatermarkFinding[];
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stopped = false;
    let close: (() => Promise<void>) | undefined;
    async function render() {
      const pdf = await openPdf(bytes);
      if (stopped) return pdf.close();
      close = pdf.close;
      try {
        const page = await pdf.doc.getPage(pageNo);
        if (stopped) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 768 / Math.max(base.width, base.height) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        if (!stopped) setPreview({
          url: canvas.toDataURL(), width: viewport.width, height: viewport.height, matrix: viewport.transform,
        });
      } finally {
        await close?.();
        close = undefined;
      }
    }
    void render().catch(() => { if (!stopped) setFailed(true); });
    return () => { stopped = true; void close?.(); close = undefined; };
  }, [bytes, pageNo]);

  const marks = findings.flatMap(f => f.geometry[pageNo] ?? []);
  return <>
    <path d="M18 65H271V348H18Z" fill="var(--plate)" stroke="currentColor" strokeWidth=".8" />
    <text x="20" y="49" fontSize="33" fontWeight="700" letterSpacing="2">PDF</text>
    <text x="109" y="47" fontSize="13">/Page {pageNo}</text>
    {preview ? <svg x="20" y="68" width="249" height="277" viewBox={`0 0 ${preview.width} ${preview.height}`}>
      <image href={preview.url} width={preview.width} height={preview.height} className="page-ink"/>
      <g transform={`matrix(${preview.matrix.join(" ")})`}>
        {marks.slice(0, 250).map((q, i) =>
          <rect key={i} transform={`translate(${q.x} ${q.y}) rotate(${q.angleDeg})`} y="0"
            width={q.w} height={q.h} fill="var(--signal)" fillOpacity=".25" stroke="var(--signal)" strokeWidth="1.5"/>
        )}
      </g>
    </svg> : <text x="45" y="205">{failed ? "Preview unavailable" : "Rendering…"}</text>}
    <path d="M12 80V59H33M255 59H277V80M277 332V354H255M33 354H12V332" stroke="currentColor" strokeWidth="2" fill="none"/>
    <text x="18" y="374" fontSize="13">{marks.length ? `${Math.min(250, marks.length)} HIGHLIGHTS` : "RENDERED PAGE"}</text>
    <path d="M217 365h53m-53 4h53m-53 4h53" stroke="currentColor"/>
  </>;
}
