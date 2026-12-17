"use client";

const GUIDE: Array<{ cls: string; line: string }> = [
  { cls: "artifact", line: "A pagination artifact explicitly identifies a watermark. It can contain text, paths, or images." },
  { cls: "vector-profile", line: "PDF Inspector wraps the page in fragmented text and dot operators. The remover recognizes this specific layout." },
  { cls: "annotation", line: "A /Stamp or /Watermark annotation sits above a page. Check for ordinary approval stamps before removal." },
  { cls: "ocg", line: "An optional content group controls layer visibility. Removing these groups can also remove ordinary artwork." },
  { cls: "xobject", line: "A Form XObject holds reusable artwork that a page draws with Do." },
  { cls: "content-stream", line: "The page draws the mark directly. Removing a text block can also remove other text in that block." },
  { cls: "raster", line: "An image-only page can contain a visible watermark. The image alone does not establish whether a mark exists." },
  { cls: "invisible-text", line: "Hidden text may be an OCR transcript. The map reports it without removing it." },
];

export default function FieldGuide() {
  return (
    <>
      <p>Select a numbered layer to inspect it. A diamond marks a finding. Use the arrows to inspect either PDF. Open HEX to see the selected bytes and their source.</p>
      <dl className="guide-list">
        {GUIDE.map((g) => (
          <div key={g.cls} className="leading-snug">
            <dt className="inline font-mono text-(--text)">{g.cls}</dt>
            <dd className="inline text-(--text-faint)"> — {g.line}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
