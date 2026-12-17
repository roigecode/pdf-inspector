import { useEffect, useId, useRef, useState } from "react";
import type { AnalysisReport } from "@/domain/watermark/model";
import type { Layer } from "./layers";
import { Plate } from "./Plates";

const WIDTH = 290;
const HEIGHT = 390;
const sheet = "M0 0H290V390H0Z";
const folded = "M0 0H226L290 64V390H0Z";
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Orthographic projection of a page at depth z, with pitch and yaw in degrees. */
function project(yaw: number, pitch: number, spacing: number, index: number, narrow: boolean, paired: boolean) {
  const mobilePair = narrow && paired && index >= 4;
  if (narrow && !mobilePair) {
    const a = (yaw - 19) * Math.PI / 180;
    const b = (pitch - 77) * Math.PI / 180;
    const z = (index - (paired ? 1.5 : 2)) * (spacing * 1.68 + 8);
    const xx = Math.cos(a), yx = -Math.sin(a);
    const xy = Math.sin(a) * Math.cos(b), yy = Math.cos(a) * Math.cos(b);
    const x = 263 - WIDTH / 2 * xx - HEIGHT / 2 * yx;
    const y = (paired ? 862 : 458) + z * Math.sin(b) - WIDTH / 2 * xy - HEIGHT / 2 * yy;
    return {
      matrix: `matrix(${xx} ${xy} ${yx} ${yy} ${x} ${y})`,
      point: (u: number, v: number, depth = 0) => [x + u*xx + v*yx, y + u*xy + v*yy + depth * Math.sin(b)],
    };
  }
  const a = (mobilePair ? yaw * .65 : yaw) * Math.PI / 180;
  // Reserve a margin for the labels at both ends of the rotation.
  const gap = Math.min(spacing * 3.08 + 8, (568 - WIDTH / 2 * Math.cos(a)) / (2 * Math.sin(a)));
  const z = (Math.min(index, 4) - 2) * gap;
  const b = Math.min(pitch * Math.PI / 180, Math.asin(Math.min(1, 63 / (2 * gap * Math.cos(a)))));
  const xx = Math.cos(a), xy = -Math.sin(a) * Math.sin(b), yy = Math.cos(b);
  const zx = Math.sin(a), zy = Math.cos(a) * Math.sin(b);
  // Keep the comparison page outside the stack even when separation is zero.
  const centerX = mobilePair ? (index === 4 ? 163 : 677) : index === 5 ? 1490 : 600 + z * zx;
  const x = centerX - WIDTH / 2 * xx;
  const y = (mobilePair ? 284 : 308 + z * zy) - HEIGHT / 2 * yy - WIDTH / 2 * xy;
  return {
    matrix: `matrix(${xx} ${xy} 0 ${yy} ${x} ${y})`,
    point: (u: number, v: number, depth = 0) => [x + u * xx + depth * zx, y + u * xy + v * yy + depth * zy],
  };
}

function Directions({ left, right, layers, select, narrow }: {
  left: number[]; right: number[]; layers: Layer[]; select: (index: number) => void; narrow: boolean;
}) {
  const x = (left[0] + right[0]) / 2;
  const y = (left[1] + right[1]) / 2;
  const length = Math.min(126, (right[0] - left[0]) / 2 - 35);
  return <g transform={`translate(${x} ${y})`} textAnchor="middle" fontSize={narrow ? 30 : 25} fontWeight="600" letterSpacing="2">
    {[5, 4].map((target, i) => {
      return <g key={target} data-layer={target} role="button" tabIndex={0} className="direction"
        aria-label={`View ${layers[target].name}`} color={i ? "var(--signal)" : "var(--line)"}
        onKeyDown={e => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(target); }
        }}>
        <title>View {layers[target].name}</title>
        <rect x={-length-10} y={i ? 0 : -96} width={length*2+20} height="96" fill="transparent"/>
        <text y={i ? 78 : -56} fill="currentColor">{layers[target].arrow}</text>
        <path transform={i ? "rotate(180)" : undefined} d={`M${-length} -27H${length}m-23 -16 23 16-23 16`}
          stroke="currentColor" strokeWidth="5" fill="none"/>
      </g>;
    })}
  </g>;
}

export default function Assembly({ report, bytes, pageNo, layers, selected, select, spacing }: {
  report: AnalysisReport; bytes: Uint8Array; pageNo: number; layers: Layer[];
  selected: number; select: (index: number) => void; spacing: number;
}) {
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver(([{contentRect}]) =>
      setNarrow(contentRect.width < 520 || contentRect.width < contentRect.height * 1.06));
    observer.observe(svg.current!);
    return () => observer.disconnect();
  }, []);
  const [angles, setAngles] = useState({ yaw: 49, pitch: 10 });
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number; moved: boolean } | null>(null);
  const paired = layers.length === 6;
  const planes = layers.map((_, i) => project(angles.yaw, angles.pitch, spacing, i, narrow, paired));
  const viewBox = narrow ? (paired ? "0 0 840 1240" : "0 0 790 920")
    : paired ? "0 -14 1680 654" : "0 -14 1200 654";
  const ink = (i: number) => i === selected ? "var(--signal)" : "var(--line)";
  return <svg ref={svg} viewBox={viewBox} className="assembly" role="group" aria-label="Exploded PDF layers"
    onPointerDown={e => {
      if (e.button !== 0) return;
      drag.current = { x: e.clientX, y: e.clientY, ...angles, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      const start = drag.current;
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) < 4 && !start.moved) return;
      start.moved = true;
      setAngles({ yaw: clamp(start.yaw + dx * .24, 8, 55), pitch: clamp(start.pitch + dy * .13, -6, 11) });
    }}
    onPointerUp={e => {
      if (drag.current && !drag.current.moved) {
        const target = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-layer]");
        if (target) select(Number(target.getAttribute("data-layer")));
      }
      drag.current = null;
    }}
    onPointerCancel={() => { drag.current = null; }}
    onDoubleClick={() => setAngles({yaw: 49, pitch: 10})}>
    <defs>
      <pattern id={id+"h"} width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke="var(--line)" strokeWidth=".8"/>
      </pattern>
      <linearGradient id={id+"g"} x2=".9" y2="1">
        <stop stopColor="var(--edge)"/><stop offset=".42" stopColor="var(--plate)"/>
        <stop offset="1" stopColor="var(--edge)"/>
      </linearGradient>
    </defs>
    <g stroke="var(--line)" strokeDasharray="3 6" opacity=".8">
      {[[0,0], [226,0], [0,HEIGHT], [WIDTH,HEIGHT]].map(([x,y],i) =>
        <path key={i} d={`M${planes[0].point(x,y,-52)}L${planes[narrow && paired ? 3 : 4].point(x,y,52)}`}/>
      )}
    </g>
    {planes.map(({matrix}, i) => {
      const outline = i >= 4 ? folded : sheet;
      const [x, y] = planes[i].point(0, 0);
      const [cx, cy] = planes[2].point(0, 0);
      return <g key={i} data-layer={i} className="plane" transform={matrix} color={ink(i)}
        style={{ "--dx": (cx-x)*.55 + "px", "--dy": (cy-y)*.55 + "px" } as React.CSSProperties}>
        <path d={outline} transform="translate(-10 -6)" stroke="currentColor" fill="var(--plate)"/>
        <path d="M0 0L-10 -6V384L0 390ZM0 0L-10 -6H216L226 0Z" fill={`url(#${id}h)`} stroke="currentColor" strokeWidth=".75"/>
        <path d={outline} transform="translate(-5 -3)" stroke="currentColor" fill="none" opacity=".65"/>
        <path className="skin" d={outline} fill={`url(#${id}g)`} stroke="currentColor" strokeWidth={i === selected ? 2.6 : 1.4}/>
        <path d={outline} transform="translate(5 5) scale(.965 .974)" fill="none" stroke="currentColor" opacity=".65" strokeWidth=".8"/>
        {i >= 4 && <path d="M226 0V64H290Z" stroke="currentColor" fill={`url(#${id}h)`}/>}
        <path d="M-9 0H17M0 -12V17M-9 390H17M0 372V402M270 390H302M290 373V403" stroke="currentColor" strokeWidth="1.5"/>
        {i === selected && <path d="M-16 1V389" stroke="currentColor" strokeWidth="3" strokeDasharray="2 3"/>}
        <g fill="currentColor" pointerEvents="none">
          <Plate index={i} bytes={bytes} report={report} pageNo={pageNo} layer={layers[i]}/>
        </g>
      </g>;
    })}
    {paired && <Directions left={planes[4].point(WIDTH, HEIGHT/2)} right={planes[5].point(0, HEIGHT/2)}
      layers={layers} select={select} narrow={narrow}/>}
    {planes.map(({point}, i) => {
      const side = narrow && (!paired || i < 4);
      const top = i % 2 === 0 || i === 5;
      const [x,y] = side ? point(WIDTH, 90) : point(top ? 66 : 102, top ? 0 : HEIGHT);
      const lx = side ? 535 : narrow ? (i === 4 ? 85 : 598) : [59, 244, 522, 652, 980, 1435][i];
      const ly = side ? (paired ? 1102 : 785) - i * 160 : narrow ? 37 : [13,565,44,609,67,67][i];
      const end = side ? ly : ly + (top ? 15 : -15);
      const marked = layers[i].marks.length > 0;
      return <g key={i} data-layer={i} className="leader" color={ink(i)}>
        <path d={side ? `M${x} ${y}L${lx-58} ${end}H${lx-(marked ? 54 : 21)}` : `M${x} ${y}L${x} ${(y+end)/2}L${lx} ${end}`} stroke="currentColor" fill="none"/>
        <circle cx={x} cy={y} r="4" fill="var(--plate)" stroke="currentColor" strokeWidth="2"/>
        <g role="button" tabIndex={0}
        aria-label={layers[i].name} aria-pressed={i === selected}
        onKeyDown={e => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(i); }
        }}
          transform={narrow ? `translate(${lx} ${ly}) scale(1.4) translate(${-lx} ${-ly})` : undefined}>
        <rect x={lx-20} y={ly-22} width="208" height="44" fill="transparent"/>
        <rect x={lx-16} y={ly-14} width="32" height="28" fill={i === selected ? "currentColor" : "var(--plate)"} stroke="currentColor"/>
        <text x={lx} y={ly} dominantBaseline="central" textAnchor="middle" fontSize="15" fill={i === selected ? "var(--plate)" : "currentColor"}>0{i+1}</text>
        <text x={lx+30} y={ly} dominantBaseline="central" fontSize={paired ? 20 : 17} fontWeight="600" fill={i === selected ? "currentColor" : "var(--text)"}>{layers[i].name}</text>
        {marked && <path d={`M${lx-40} ${ly}l6 -6 6 6 -6 6Z`} fill="var(--signal)"/>}
        </g>
      </g>;
    })}
  </svg>;
}
