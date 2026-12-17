"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { AnalysisReport } from "@/domain/watermark/model";
import Assembly from "./Assembly";
import { hex, layers, type Comparison, type Layer } from "./layers";

function ByteWindow({ layer }: { layer: Layer }) {
  const [offset, setOffset] = useState(0);
  const size = 128;
  const { match, bytes, start } = layer;
  return <>
    <div className="byte-source">
      <span>{layer.source}</span>
      <button disabled={!offset} onClick={() => setOffset(offset - size)} aria-label="Previous bytes">←</button>
      <button disabled={offset + size >= bytes.length} onClick={() => setOffset(offset + size)} aria-label="Next bytes">→</button>
    </div>
    {match && <p className="operator">{match.kind ?? "Text operand"} at 0x{hex(match.start, 8)} · {match.payload}</p>}
    <div className="byte-table">
      {Array.from({length: Math.ceil(bytes.subarray(offset, offset + size).length / 16)}, (_, i) => {
        const p = offset + i * 16;
        const row = Array.from(bytes.subarray(p, p + 16));
        return <div key={i}>
          <span>{hex(p + start, 8)}</span>
          <code>{row.map((b,j) => {
            const address = start+p+j;
            return match && address >= match.start && address < match.end
              ? <mark key={j}>{hex(b)} </mark> : hex(b)+" ";
          })}</code>
          <span>{row.map(b => b >= 32 && b <= 126 ? String.fromCharCode(b) : ".").join("")}</span>
        </div>;
      })}
      {!bytes.length && "No bytes for this layer."}
    </div>
  </>;
}

function HexInspector({ data, index, select }: { data: Layer[]; index: number; select: (i: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const layer = data[index];
  return <>
    <button className="layer-readout" onClick={() => dialog.current?.showModal()} aria-label="Inspect layer bytes">
      <span><strong>0{index+1} / {layer.name}</strong><span className="hex-link">HEX ↗</span></span>
      <span className="readout-detail">{layer.marks.length ? "◆ " + layer.marks.join(" · ") : layer.description}</span>
    </button>
    <dialog className="lab-dialog" ref={dialog} aria-label="Hex inspector" onClick={e => {
      if (e.target === dialog.current) dialog.current.close();
    }}>
      <div>
        <div className="dialog-head"><h2>Hex inspector</h2><button onClick={() => dialog.current?.close()} aria-label="Close hex inspector">×</button></div>
        <div className="hex-tabs">
          {data.map(({name}, i) => <button key={name} aria-pressed={index === i} onClick={() => select(i)}>{name}</button>)}
        </div>
        <p>{layer.description}</p>
        {layer.marks.length > 0 && <p className="operator">◆ {layer.marks.join(" · ")}</p>}
        <ByteWindow layer={layer} key={index}/>
        <p className="source-note">
          {index === 1 || index === 2 ? "Offsets refer to this normalized dictionary excerpt. The source object may be compressed."
            : index === 3 ? "Offsets refer to the selected stream. The window shows up to 512 bytes."
            : index === 5 ? "Offsets refer to the comparison file."
            : "Offsets refer to the original PDF file."}
        </p>
      </div>
    </dialog>
  </>;
}

export default function Blueprint({ report, bytes, error, actions, comparison, startOnClean }: {
  report?: AnalysisReport; bytes?: Uint8Array; actions?: ReactNode; error?: string;
  comparison?: Comparison; startOnClean?: boolean;
}) {
  const id = useId();
  const [pageNo, setPageNo] = useState(1);
  const [spacing, setSpacing] = useState(90);
  const [reset, setReset] = useState(0);
  const data = useMemo(() => report && bytes ? layers(report, bytes, pageNo, comparison) : [], [report, bytes, pageNo, comparison]);
  const [choice, select] = useState<number | null>(null);
  const first = data[3]?.match ? 3 : data.findIndex(l => l.marks.length > 0);
  const index = choice ?? (startOnClean && comparison ? 5 : Math.max(0, first));
  if (!report || !bytes) return <div className="blueprint">
    <div className="map-loading" role="status">{error || "Reading sample PDF…"}</div>
    <div key="dock" className="map-dock with-file">{actions}</div>
  </div>;
  const count = report.structure.pages.length;
  return <div className="blueprint">
    <div className="map-top">
      <div className="file-label">
        {actions && <b>SAMPLE</b>}
        <span>{index === 5 && comparison ? comparison.fileName : report.document.fileName}</span>
      </div>
      <div className="page-nav">
        {count > 1 && <button aria-label="Previous page" disabled={pageNo === 1} onClick={() => { setPageNo(pageNo-1); select(null); }}>←</button>}
        <span>Page {pageNo} / {count}</span>
        {count > 1 && <button aria-label="Next page" disabled={pageNo === count} onClick={() => { setPageNo(pageNo+1); select(null); }}>→</button>}
      </div>
    </div>
    <div className="drawing">
      <Assembly key={reset} report={report} pageNo={pageNo} bytes={bytes} layers={data} selected={index}
        select={select} spacing={spacing}/>
    </div>
    <div className="map-caption">
      <span><i>◆</i> Finding</span>
      <span>Drag to rotate · Select a layer</span>
    </div>
    <div key="dock" className={actions ? "map-dock with-file" : "map-dock"}>
      {actions}
      <HexInspector key={pageNo} data={data} index={index} select={select}/>
      <div className="spacing">
        <label htmlFor={id}>Separation <span>{spacing}%</span></label>
        <input id={id} type="range" value={spacing} min={0} max={100}
          onChange={e => setSpacing(e.target.valueAsNumber)}/>
        <button title="Reset view" aria-label="Reset view" onClick={() => { setSpacing(90); setReset(reset+1); select(null); }}>
          <svg viewBox="0 0 24 24" width="20" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>
          </svg>
        </button>
      </div>
    </div>
  </div>;
}
