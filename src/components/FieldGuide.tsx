"use client";

const GUIDE: Array<{ cls: string; line: string }> = [
  {
    cls: "annotation",
    line: "/Watermark or /Stamp objects in /Annots — delete the object. Trivial.",
  },
  {
    cls: "ocg",
    line: "content gated by an optional-content 'layer' (/OC … BDC … EMC) — cut the span, drop the layer. Trivial.",
  },
  {
    cls: "xobject",
    line: "a reusable Form XObject painted via the Do operator — delete the invocation + resource. Trivial.",
  },
  {
    cls: "content-stream",
    line: "operators inline in /Contents — pattern-match excision; strength depends entirely on how separable the operators are from real content.",
  },
  {
    cls: "raster",
    line: "burned into page pixels — removal needs image inpainting over body text: destructive.",
  },
  {
    cls: "invisible-text",
    line: "render mode 3/7, white-on-white, 1pt glyphs — trivial once found, gone after any re-render.",
  },
];

export default function FieldGuide() {
  return (
    <details className="rounded-md border border-(--border) bg-(--panel)">
      <summary className="cursor-pointer px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-(--text-faint) select-none hover:text-(--text)">
        ▾ watermark field guide — the six classes
      </summary>
      <dl className="flex flex-col gap-2 border-t border-(--border) px-3 py-2.5">
        {GUIDE.map((g) => (
          <div key={g.cls} className="text-[11px] leading-snug">
            <dt className="inline font-mono text-(--text)">{g.cls}</dt>
            <dd className="inline text-(--text-faint)"> — {g.line}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
