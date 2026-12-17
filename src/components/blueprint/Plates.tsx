import { memo } from "react";
import type { AnalysisReport, PageStructure } from "@/domain/watermark/model";
import { hex, type Layer } from "./layers";
import PagePlate from "./PagePlate";

function Index({ report, bytes }: { report: AnalysisReport; bytes: Uint8Array }) {
  return <>
    <text x="22" y="49" fontSize="27" fontWeight="600">%PDF-{report.document.pdfVersion}</text>
    <path d="M19 61H271M19 66H271M19 295H271M19 338H271" stroke="currentColor"/>
    {Array.from({length: 14}, (_, i) =>
      <g key={i} transform={`translate(21 ${86 + i * 15})`}>
        <text fontSize="10" opacity=".7">{hex(i * 8, 4)}</text>
        <text x="41" fontSize="12" letterSpacing=".6">{Array.from(bytes.subarray(i * 8, i * 8 + 8), b => hex(b)).join(" ")}</text>
      </g>
    )}
    <text x="21" y="323" fontSize="16">startxref</text>
    <text x="21" y="367" fontSize="20">%%EOF</text>
    {Array.from(bytes.subarray(0, 42), (b, i) =>
      <rect key={i} x={149 + i * 2.8} y={347} width={1 + (b % 3) * .5} height={22} fill="currentColor" opacity={b % 2 ? .9 : .45}/>
    )}
  </>;
}

function Tree({ page, root }: { page: PageStructure; root: string }) {
  const nodes = [
    ["/Catalog", root], ["/Pages", page.parent], ["/Page", page.ref],
    ["/Resources", ""], ["/Contents", `×${page.streamCount}`], ["/Annots", `×${page.annotations}`],
  ];
  return <>
    <path d="M38 73V113H82M66 138V183H101M95 199V334H126M95 236H126M95 285H126"
      stroke="currentColor" strokeWidth="1.8" fill="none"/>
    {nodes.map(([label, value], i) => {
      const x = 21 + Math.min(i, 3) * 28;
      const y = [26, 92, 157, 218, 267, 316][i];
      return <g key={label} transform={`translate(${x} ${y})`}>
        <rect width={245 - x} height="38" stroke="currentColor" fill="var(--plate)"/>
        <path d={`M4 43H${250-x}V4`} fill="none" stroke="currentColor" opacity=".5"/>
        <rect width="5" height="38" fill="currentColor"/>
        <text x="13" y="24" fontSize={i < 3 ? 17 : 13}>{label}</text>
        <text x={235-x} y="23" textAnchor="end" fontSize="11">{value}</text>
        <circle cx="-10" cy="19" r="3.5" stroke="currentColor" fill="var(--plate)"/>
      </g>;
    })}
  </>;
}

function Resources({ page }: { page: PageStructure }) {
  return <>
    <text x="20" y="41" fontSize="19">/Resources</text>
    <path d="M18 52H272M18 56H272" stroke="currentColor"/>
    <rect x="19" y="73" width="248" height="118" fill="none" stroke="currentColor"/>
    <path d="M11 91H278M11 114H278M11 168H278M11 181H278M34 67V200M177 67V200"
      stroke="currentColor" opacity=".7" strokeDasharray="4 3"/>
    {page.fonts.length ? <text x="30" y="168" fontSize="115" fontFamily="Georgia,serif" fill="currentColor" fillOpacity=".2" stroke="currentColor">Aa</text>
      : <path d="M29 163l59-54 24 22 26-19 41 51z" stroke="currentColor" fill="none"/>}
    <text x="198" y="142" fontSize="28">01</text>
    {[...page.fonts, ...page.objects].slice(0, 4).map((name, i) =>
      <text key={i} x="19" y={219 + 21 * i} fontSize="12">{name.slice(0, 32)}</text>
    )}
    <path d="M18 295H269M18 300H269" stroke="currentColor"/>
    {Array.from({ length: 9 }, (_, i) =>
      <g key={i} transform={`translate(${20+27*i} 313)`}>
        <rect width="24" height="34" fill="currentColor" fillOpacity={i / 9} stroke="currentColor"/>
        <text x="5" y="51" fontSize="10">{hex(i * 31)}</text>
      </g>
    )}
  </>;
}

function Packets({ layer }: { layer: Layer }) {
  const { bytes, match, start } = layer;
  return <>
    <text x="18" y="37" fontSize="20">/Contents</text>
    <text x="270" y="36" textAnchor="end" fontSize="11">{hex(start, 8)}</text>
    <path d="M16 47H274" stroke="currentColor"/>
    {Array.from(bytes.subarray(0, 104), (b, i) => {
      const hit = match && i + start >= match.start && i + start < match.end;
      return <g key={i} transform={`translate(${21 + i%8 * 31.5} ${60 + Math.floor(i/8)*22.5})`}>
        <path d="M0 0l-4 -3h27l4 3M0 0l-4 -3v17l4 3" stroke="currentColor" strokeWidth=".55" fill="var(--plate)"/>
        <rect width="27" height="17" stroke="currentColor" strokeWidth=".6" fill="currentColor" fillOpacity={hit ? 1 : .04 + (b%5)*.035}/>
        <text x="13.5" y="13" textAnchor="middle" fontSize="12" fill={hit ? "var(--plate)" : "currentColor"}>{hex(b)}</text>
      </g>;
    })}
    <text x="19" y="370" fontSize="13">{match ? `${match.kind ? "" : "Tj/TJ  "}${match.payload.slice(0, 23)}` : layer.source}</text>
  </>;
}

export const Plate = memo(function Plate({ report, bytes, pageNo, index, layer }: {
  report: AnalysisReport; bytes: Uint8Array; pageNo: number; index: number; layer: Layer;
}) {
  const page = report.structure.pages[pageNo - 1];
  switch (index) {
    case 0: return <Index report={report} bytes={bytes}/>;
    case 1: return <Tree root={report.structure.root} page={page}/>;
    case 2: return <Resources page={page}/>;
    case 3: return <Packets layer={layer}/>;
    case 5: return layer.pageBytes && <PagePlate key={pageNo} bytes={layer.pageBytes} pageNo={pageNo} findings={[]}/>;
    default: return <PagePlate key={pageNo} bytes={bytes} pageNo={pageNo} findings={report.watermarks}/>;
  }
});
