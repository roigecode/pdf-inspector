/**
 * Low-level content-stream surgery helpers (the "content-stream" attack class).
 *
 * A PDF page's /Contents is a sequence of graphics operators. Text is drawn
 * inside BT..ET text objects with Tj / TJ operators. A tiled stamp watermark
 * is — structurally — just BT..ET blocks whose drawn strings repeat many
 * times per page. That uniformity is exactly what makes it removable.
 */

export const WATERMARK_WORD_RE =
  /(watermark|draft|confidential|sample|do not copy|specimen|preview|evaluation|unregistered|trial|proof|void)/i;

const OCTAL_RE = /\\([0-3][0-7]{2}|[0-7]{1,2})/g;
const LITERAL_TJ_RE = /\((?:[^()\\]|\\.)*\)\s*Tj/g;
const HEX_TJ_RE = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
const TJ_ARRAY_RE = /\[(?:[^\[\]\\]|\\.)*\]\s*TJ/g;
const LITERAL_IN_TJ_RE = /\((?:[^()\\]|\\.)*\)/g;

/** Uint8Array -> latin1 string (content streams are byte-oriented). */
export function bytesToLatin1(u8: Uint8Array): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < u8.length; i += CHUNK) {
    s += String.fromCharCode(...u8.subarray(i, i + CHUNK));
  }
  return s;
}

export function latin1ToBytes(s: string): Uint8Array {
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff;
  return u;
}

/** Decode a PDF literal string body (octal escapes, escaped parens). */
export function decodePdfLiteral(inner: string): string {
  return inner
    .replace(OCTAL_RE, (_, o: string) => String.fromCharCode(parseInt(o, 8)))
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\([nrtbf])/g, (_, c: string) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" })[c as string] ?? c);
}

function decodeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

/** Every text string drawn by a content-stream fragment (Tj literal, Tj hex, TJ arrays). */
export function* drawnStrings(fragment: string): Generator<string> {
  let m: RegExpExecArray | null;
  const lit = new RegExp(LITERAL_TJ_RE.source, "g");
  while ((m = lit.exec(fragment))) {
    yield decodePdfLiteral(m[0].slice(m[0].indexOf("(") + 1, m[0].lastIndexOf(")")));
  }
  const hex = new RegExp(HEX_TJ_RE.source, "g");
  while ((m = hex.exec(fragment))) yield decodeHex(m[1]);
  const arr = new RegExp(TJ_ARRAY_RE.source, "g");
  while ((m = arr.exec(fragment))) {
    const inner = new RegExp(LITERAL_IN_TJ_RE.source, "g");
    let lm: RegExpExecArray | null;
    let joined = "";
    while ((lm = inner.exec(m[0]))) joined += decodePdfLiteral(lm[0].slice(1, -1));
    if (joined) yield joined;
  }
}

/** Locate an exact text operand, including its original PDF escapes. */
export function findTextOperator(content: string, payloads: ReadonlySet<string>) {
  if (!payloads.size) return;
  for (const pattern of [LITERAL_TJ_RE, HEX_TJ_RE, TJ_ARRAY_RE]) {
    for (const token of content.matchAll(pattern)) {
      for (const payload of drawnStrings(token[0])) {
        if (payloads.has(payload)) {
          return { start: token.index, end: token.index + token[0].length, payload };
        }
      }
    }
  }
}

/** Strings drawn >= minRepeat times — the repetition fingerprint of a tiled stamp. */
export function tiledStringCensus(content: string, minRepeat = 4): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of drawnStrings(content)) {
    if (s.trim()) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  for (const [s, n] of counts) if (n < minRepeat) counts.delete(s);
  return counts;
}

/**
 * Excise every BT..ET block that draws a kill-set string or a watermark
 * keyword. Returns the new stream text and how many blocks were cut.
 * Heuristic by design: whole text objects are removed, so a block mixing
 * payload and body text would lose body text too — callers report this
 * as "heuristic" removability.
 */
export function exciseTextBlocks(
  content: string,
  killSet: ReadonlySet<string>,
): { out: string; removed: number; removedStrings: Set<string> } {
  let removed = 0;
  const removedStrings = new Set<string>();
  const out = content.replace(/BT[\s\S]*?ET/g, (block) => {
    const drawn = new Set(drawnStrings(block));
    const hit =
      WATERMARK_WORD_RE.test(block) || [...drawn].some((d) => killSet.has(d));
    if (hit) {
      removed++;
      for (const d of drawn) removedStrings.add(d);
      return "";
    }
    return block;
  });
  return { out, removed, removedStrings };
}
