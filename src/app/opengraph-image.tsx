/**
 * Link-preview card (WhatsApp, Slack, X, iMessage…) — a stripped-down
 * rendering of the app's own UI: the terminal mark, the tagline, and both
 * directions the lab works in (strip a watermark, then re-embed one that
 * survives). Crawlers execute no JS, so this is baked here rather than
 * screenshotted from the live UI.
 *
 * Must stay reachable without auth — see the matcher in src/proxy.ts. It
 * carries no user data, only the product's own chrome.
 */
import { ImageResponse } from "next/og";

export const alt =
  "pdf-inspector — strip a PDF watermark, or embed one that cannot be stripped";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#0a0a0f";
const TEXT = "#d4d4d8";
const FAINT = "#71717a";
const EMERALD = "#6ee7b7";
const BORDER = "rgb(255 255 255 / 0.1)";

const PAGE_W = 170;
const PAGE_H = 227;
/** Both stamp sets lean the same way, matching the real watermark. */
const ANGLE = -38;

/**
 * Stamp bands per stage, given as centre points so they can be spread over the
 * whole page. Same angle throughout, so the two stamped stages are told apart
 * by density and by their captions rather than by hue alone.
 *
 * Satori does not clip absolutely-positioned children to an overflow:hidden
 * parent, so each band is kept inside the page by hand. An 86x14 bar rotated
 * -38° spans 76.4x64.0 once rotated, so centres must stay within
 * cx ∈ [38, 132] and cy ∈ [32, 195] for a 170x227 page.
 */
const BAND_W = 86;
const BAND_H = 14;
const BANDS = {
  removable: {
    fill: "rgb(244 63 94 / 0.32)",
    edge: "rgb(244 63 94 / 0.5)",
    at: [
      { cx: 60, cy: 50 },
      { cx: 112, cy: 92 },
      { cx: 58, cy: 128 },
      { cx: 110, cy: 172 },
    ],
  },
  locked: {
    fill: "rgb(16 185 129 / 0.32)",
    edge: "rgb(16 185 129 / 0.55)",
    at: [
      { cx: 52, cy: 48 },
      { cx: 108, cy: 70 },
      { cx: 50, cy: 100 },
      { cx: 105, cy: 122 },
      { cx: 52, cy: 152 },
      { cx: 108, cy: 172 },
      { cx: 78, cy: 192 },
    ],
  },
} as const;

type Variant = "clean" | keyof typeof BANDS;

/** One mock document page, optionally stamped. */
function Page({ variant }: { variant: Variant }) {
  const bands = variant === "clean" ? null : BANDS[variant];
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: PAGE_W,
        height: PAGE_H,
        borderRadius: 3,
        background: "#ffffff",
        position: "relative",
        boxShadow: "0 6px 28px rgb(0 0 0 / 0.5)",
      }}
    >
      {/* text block stand-ins */}
      <div style={{ display: "flex", flexDirection: "column", padding: 18, gap: 7 }}>
        <div style={{ width: 90, height: 9, borderRadius: 2, background: "#6d28d9" }} />
        <div style={{ width: 114, height: 5, borderRadius: 2, background: "#c4b5fd" }} />
        <div style={{ width: 134, height: 1, background: "#6d28d9", marginTop: 5 }} />
        <div
          style={{ width: 106, height: 7, borderRadius: 2, background: "#3f3f46", marginTop: 10 }}
        />
        {[134, 118, 130, 100, 122, 82].map((w, i) => (
          <div key={i} style={{ width: w, height: 4, borderRadius: 2, background: "#d4d4d8" }} />
        ))}
      </div>

      {bands?.at.map((pos, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: pos.cx - BAND_W / 2,
            top: pos.cy - BAND_H / 2,
            width: BAND_W,
            height: BAND_H,
            background: bands.fill,
            borderTop: `1px solid ${bands.edge}`,
            borderBottom: `1px solid ${bands.edge}`,
            transform: `rotate(${ANGLE}deg)`,
          }}
        />
      ))}
    </div>
  );
}

function Stage({ variant, label, tone }: { variant: Variant; label: string; tone: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <Page variant={variant} />
      <div
        style={{ display: "flex", marginTop: 12, fontSize: 12, letterSpacing: 2.5, color: tone }}
      >
        {label}
      </div>
    </div>
  );
}

/**
 * Labelled arrow between two stages; nudged up to sit level with the pages.
 * Fixed width so the rows line up despite their labels differing in length.
 */
function Step({ label }: { label: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: 120,
        alignItems: "center",
        gap: 6,
        paddingBottom: 28,
      }}
    >
      <div style={{ display: "flex", fontSize: 13, letterSpacing: 1, color: FAINT }}>{label}</div>
      <div style={{ display: "flex", fontSize: 24, color: TEXT }}>→</div>
    </div>
  );
}

function Flow({
  from,
  to,
  step,
}: {
  from: { variant: Variant; label: string; tone: string };
  to: { variant: Variant; label: string; tone: string };
  step: string;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
      <Stage {...from} />
      <Step label={step} />
      <Stage {...to} />
    </div>
  );
}

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          background: BG,
          padding: "44px 70px",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        {/* left: identity */}
        <div style={{ display: "flex", flexDirection: "column", width: 470 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                display: "flex",
                width: 42,
                height: 42,
                borderRadius: 8,
                border: `1px solid ${BORDER}`,
                background: "rgb(0 0 0 / 0.3)",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 19,
                color: EMERALD,
              }}
            >
              &gt;_
            </div>
            <div style={{ display: "flex", fontSize: 34, fontWeight: 600, color: TEXT }}>
              pdf-inspector
            </div>
          </div>

          {/* Explicit lines: letting Satori wrap this stretched the space
              between "watermark" and "reverse-" into a visible double gap. */}
          <div style={{ display: "flex", flexDirection: "column", marginTop: 30 }}>
            {["watermark", "reverse-engineering", "lab"].map((line) => (
              <div
                key={line}
                style={{ display: "flex", fontSize: 42, lineHeight: 1.18, color: "#fafafa" }}
              >
                {line}
              </div>
            ))}
          </div>
        </div>

        {/* right: both directions, one per row */}
        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <Flow
            from={{ variant: "removable", label: "WATERMARKED", tone: FAINT }}
            step="deobfuscate"
            to={{ variant: "clean", label: "CLEANED", tone: TEXT }}
          />
          <Flow
            from={{ variant: "clean", label: "ORIGINAL", tone: FAINT }}
            step="obfuscate"
            to={{ variant: "locked", label: "UNREMOVABLE", tone: EMERALD }}
          />
        </div>
      </div>
    ),
    size,
  );
}
