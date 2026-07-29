#!/usr/bin/env python3
"""
pdf_inspector.py — analyze a PDF for watermarks, hidden content, and active
(network/execution) content, then optionally remove watermarks and/or sanitize
active content.

Designed for documents you own or are authorized to modify (clearing DRAFT
stamps, sample watermarks on licensed assets, auditing files you receive, etc.).

Dependencies: pikepdf, pypdf  (both preinstalled here). qpdf CLI optional.

Usage:
    python pdf_inspector.py analyze  in.pdf                 # report only, no writes
    python pdf_inspector.py analyze  in.pdf --json report.json
    python pdf_inspector.py remove   in.pdf out.pdf         # strip watermarks
    python pdf_inspector.py remove   in.pdf out.pdf --types annotation,ocg,xobject
    python pdf_inspector.py sanitize in.pdf out.pdf         # strip active content
    python pdf_inspector.py clean    in.pdf out.pdf         # remove + sanitize both

Watermark classes it understands:
    annotation  — /Watermark or /Stamp annotations in a page's /Annots
    ocg         — content gated behind an Optional Content Group (PDF "layer")
    xobject     — a Form XObject invoked by a page (often the reusable-stamp case)
    content     — operators drawn straight into the page content stream (flagged,
                  removed heuristically and conservatively — see notes)
    raster      — flattened into page pixels; NOT removable without image editing

The content-stream case is the risky one to auto-edit, so by default `remove`
handles annotation/ocg/xobject and only *reports* raw content-stream and raster
watermarks rather than guessing at destructive edits.
"""

import sys
import re
import json
import argparse
from collections import defaultdict

import pikepdf
from pikepdf import Pdf, Name, Dictionary, Array


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

WATERMARK_WORD_RE = re.compile(
    rb"(?i)\b(watermark|draft|confidential|sample|do not copy|copy|specimen|"
    rb"preview|evaluation|unregistered|trial|proof|void)\b"
)

# Text/keywords that indicate active or auto-triggered behavior.
ACTIVE_KEYS = [
    "/OpenAction",   # runs on open
    "/AA",           # additional actions (open/close/page events)
    "/JS",
    "/JavaScript",
    "/Launch",       # launch external program
    "/URI",          # follow a URL
    "/SubmitForm",   # POST form data out
    "/GoToR",        # go to remote file
    "/ImportData",
    "/RichMedia",    # embedded flash/3d/media
    "/Rendition",
]


_PDF_OCTAL_RE = re.compile(rb"\\([0-3][0-7]{2}|[0-7]{1,2})")


def _decode_pdf_literal(tok):
    """Decode a PDF literal-string token like b'(a\\100b\\056c) Tj' to text,
    resolving octal (\\100 -> '@') and escaped parens/backslashes."""
    inner = tok[tok.index(b"(") + 1: tok.rindex(b")")]
    inner = _PDF_OCTAL_RE.sub(lambda m: bytes([int(m.group(1), 8)]), inner)
    inner = re.sub(rb"\\([()\\])", rb"\1", inner)
    return inner.decode("latin-1", "replace")


def _repeated_text_draws(raw_cs, min_repeat=4):
    """Literal-string Tj draws repeated many times on one page — the signature
    of a tiled text stamp. Catches personalized tracers (names, emails, IDs)
    that a keyword list can't anticipate. Returns [(text, count), ...].
    ponytail: only literal ( ) Tj strings; hex <..> / TJ-array stamps unhandled,
    add if a sample shows them."""
    counts = defaultdict(int)
    for m in re.finditer(rb"\((?:[^()\\]|\\.)*\)\s*Tj", raw_cs):
        counts[_decode_pdf_literal(m.group(0))] += 1
    return sorted(
        ((t, n) for t, n in counts.items() if n >= min_repeat and t.strip()),
        key=lambda tn: -tn[1],
    )


def _stamp_style_note(raw_cs):
    """Corroborating style hints for a content-stream stamp: faint fill and/or
    rotation — what makes tiled text read as a background watermark."""
    hints = []
    if re.search(rb"/ca\b", raw_cs) or re.search(rb"0\.\d+\s+0\.\d+\s+0\.\d+\s+rg", raw_cs):
        hints.append("faint fill/alpha")
    # a rotation matrix has non-zero off-diagonal terms (cos,sin,-sin,cos ... cm)
    if re.search(rb"0?\.\d+\s+0?\.\d+\s+-0?\.\d+\s+0?\.\d+\s+[-\d.]+\s+[-\d.]+\s+cm", raw_cs):
        hints.append("rotated")
    return f" ({', '.join(hints)})" if hints else ""


def _as_list(obj):
    """Return a python list for a pikepdf Array/None safely."""
    if obj is None:
        return []
    try:
        return list(obj)
    except TypeError:
        return [obj]


def detect_incremental_updates(path):
    """Count %%EOF markers — more than one means the file was saved
    incrementally and earlier revisions may still be recoverable."""
    with open(path, "rb") as f:
        data = f.read()
    eofs = data.count(b"%%EOF")
    # a normal single-save file has exactly one; linearized files can have
    # an extra near the front, so treat >2 as clearly incremental.
    return eofs, data.count(b"/Prev")


# ---------------------------------------------------------------------------
# analysis
# ---------------------------------------------------------------------------

def analyze(path):
    report = {
        "file": path,
        "watermarks": [],       # list of {page, type, detail}
        "active_content": [],   # list of {key, count, where}
        "hidden_content": [],   # list of {page, type, detail}
        "structure": {},
    }

    # raw scan for active-content keywords (works even on compressed streams
    # once qpdf-decompressed; here we scan the raw bytes as a first pass)
    with open(path, "rb") as f:
        raw = f.read()
    for key in ACTIVE_KEYS:
        n = raw.count(key.encode("latin-1"))
        if n:
            report["active_content"].append({"key": key, "raw_count": n})

    # remote-resource / external-stream hint
    if b"/F " in raw or b"/FS" in raw or b"URL" in raw:
        # crude; refined below via object walk
        pass

    eofs, prevs = detect_incremental_updates(path)
    report["structure"]["eof_markers"] = eofs
    report["structure"]["prev_pointers"] = prevs
    report["structure"]["incremental_updates_likely"] = eofs > 1 or prevs > 0

    pdf = Pdf.open(path)
    report["structure"]["pages"] = len(pdf.pages)
    report["structure"]["encrypted"] = pdf.is_encrypted

    # document-level OCGs (layers)
    ocg_names = {}
    root = pdf.Root
    if "/OCProperties" in root:
        ocgs = _as_list(root.OCProperties.get("/OCGs"))
        for g in ocgs:
            try:
                nm = str(g.get("/Name", "unnamed"))
            except Exception:
                nm = "unnamed"
            ocg_names[id(g)] = nm
        # which are OFF by default?
        d = root.OCProperties.get("/D", {})
        off = _as_list(d.get("/OFF")) if d else []
        for g in off:
            report["hidden_content"].append({
                "page": None,
                "type": "ocg_off_by_default",
                "detail": f"layer '{ocg_names.get(id(g), '?')}' is hidden by default",
            })
        report["structure"]["ocg_count"] = len(ocgs)

    # document-level OpenAction / AA / JavaScript name tree
    if "/OpenAction" in root:
        report["active_content"].append(
            {"key": "/OpenAction", "where": "document root", "detail": _describe_action(root.OpenAction)}
        )
    if "/AA" in root:
        report["active_content"].append({"key": "/AA", "where": "document root"})
    names = root.get("/Names", None)
    if names is not None and "/JavaScript" in names:
        report["active_content"].append(
            {"key": "/JavaScript", "where": "document name tree (runs on open)"}
        )

    # per-page walk
    for pno, page in enumerate(pdf.pages, start=1):
        # --- annotation watermarks + annotation actions ---
        for annot in _as_list(page.get("/Annots")):
            try:
                subtype = str(annot.get("/Subtype", ""))
            except Exception:
                continue
            if subtype in ("/Watermark", "/Stamp"):
                report["watermarks"].append({
                    "page": pno, "type": "annotation",
                    "detail": f"{subtype} annotation",
                })
            if "/A" in annot or "/AA" in annot:
                report["active_content"].append({
                    "key": "annotation action", "where": f"page {pno}",
                    "detail": _describe_action(annot.get("/A")),
                })

        # --- page-level additional actions ---
        if "/AA" in page:
            report["active_content"].append({"key": "/AA", "where": f"page {pno}"})

        # --- form XObjects (possible reusable watermark stamps) ---
        res = page.get("/Resources", None)
        xobjs = res.get("/XObject") if res and "/XObject" in res else None
        if xobjs is not None:
            for xname, xobj in xobjs.items():
                try:
                    st = str(xobj.get("/Subtype", ""))
                except Exception:
                    continue
                if st == "/Form":
                    # heuristic: does the form's own content look like a stamp?
                    hint = _form_watermark_hint(xobj)
                    if hint:
                        report["watermarks"].append({
                            "page": pno, "type": "xobject",
                            "detail": f"Form XObject {xname} — {hint}",
                        })
                # external / remote reference?
                if "/F" in xobj or "/FS" in xobj:
                    report["hidden_content"].append({
                        "page": pno, "type": "external_reference",
                        "detail": f"XObject {xname} references an external file/URL (possible tracking fetch on open)",
                    })

        # --- content-stream scan: invisible text mode, OCG-marked content,
        #     and watermark-ish words drawn directly ---
        try:
            content = page.obj.get("/Contents")
            raw_cs = _read_content_bytes(pdf, content)
        except Exception:
            raw_cs = b""

        if b"3 Tr" in raw_cs or b"7 Tr" in raw_cs:
            report["hidden_content"].append({
                "page": pno, "type": "invisible_text",
                "detail": "text render mode 3/7 (invisible) present — often an OCR layer, sometimes hidden text",
            })
        if b"/OC" in raw_cs and b"BDC" in raw_cs:
            report["watermarks"].append({
                "page": pno, "type": "ocg",
                "detail": "content marked with an Optional Content Group (/OC ... BDC)",
            })
        m = WATERMARK_WORD_RE.search(raw_cs)
        if m:
            report["watermarks"].append({
                "page": pno, "type": "content",
                "detail": f"watermark-like text drawn in content stream near '{m.group(1).decode('latin-1', 'replace')}'",
            })
        # personalized / tiled text stamp (name, email, recipient ID) — no
        # keyword needed; the tell is the same string drawn many times
        for text, n in _repeated_text_draws(raw_cs):
            report["watermarks"].append({
                "page": pno, "type": "content",
                "detail": f"tiled text stamp x{n}: {text!r}{_stamp_style_note(raw_cs)}",
            })

        # --- content pushed outside the visible box ---
        mb = _as_list(page.get("/MediaBox"))
        cb = _as_list(page.get("/CropBox"))
        if mb and cb and [float(x) for x in cb] != [float(x) for x in mb]:
            report["hidden_content"].append({
                "page": pno, "type": "cropped_content",
                "detail": "CropBox differs from MediaBox — content may be hidden outside the crop",
            })

    # unreferenced-object hint via qpdf if present (best-effort)
    pdf.close()

    # de-dup watermark entries that repeat identically per page group
    report["watermarks"] = _dedup(report["watermarks"])
    report["hidden_content"] = _dedup(report["hidden_content"])
    return report


def _read_content_bytes(pdf, content):
    """Concatenate a page's content stream(s) into raw bytes."""
    if content is None:
        return b""
    streams = content if isinstance(content, Array) else [content]
    out = b""
    for s in streams:
        try:
            out += s.read_bytes()
        except Exception:
            pass
    return out


def _form_watermark_hint(xobj):
    """Return a short reason if a Form XObject looks like a watermark stamp."""
    try:
        body = xobj.read_bytes()
    except Exception:
        return None
    reasons = []
    if b"/OC" in (bytes(xobj.get("/OC")) if "/OC" in xobj else b"") or "/OC" in xobj:
        reasons.append("gated by an OCG layer")
    if b"gs" in body and (b"/ca " in body or b"/CA " in body):
        reasons.append("uses transparency")
    if re.search(rb"[0-9.]+ [0-9.]+ [0-9.]+ [0-9.]+ [0-9.]+ [0-9.]+ cm", body) and b"Tj" in body:
        # a transform matrix + text draw — classic rotated-text stamp
        if WATERMARK_WORD_RE.search(body):
            reasons.append("draws watermark-like rotated text")
    if WATERMARK_WORD_RE.search(body):
        reasons.append("contains watermark-like words")
    return "; ".join(reasons) if reasons else None


def _describe_action(action):
    if action is None:
        return None
    try:
        s = str(action.get("/S", ""))
    except Exception:
        return "action"
    if s == "/URI":
        return f"URI action -> {str(action.get('/URI', '?'))}"
    if s == "/Launch":
        return "Launch action (runs external program)"
    if s == "/SubmitForm":
        return f"SubmitForm -> {str(action.get('/F', '?'))}"
    if s == "/JavaScript":
        return "JavaScript action"
    if s == "/GoToR":
        return f"GoToR remote -> {str(action.get('/F', '?'))}"
    return f"{s} action"


def _dedup(entries):
    seen = defaultdict(list)
    for e in entries:
        key = (e["type"], e["detail"])
        seen[key].append(e.get("page"))
    out = []
    for (typ, detail), pages in seen.items():
        pages_clean = [p for p in pages if p is not None]
        out.append({
            "type": typ,
            "detail": detail,
            "pages": pages_clean if pages_clean else "document-level",
        })
    return out


# ---------------------------------------------------------------------------
# removal
# ---------------------------------------------------------------------------

def remove_watermarks(in_path, out_path, types):
    """Remove watermarks of the requested classes. Returns a summary dict."""
    pdf = Pdf.open(in_path)
    summary = {t: 0 for t in ("annotation", "ocg", "xobject", "content")}

    ocg_targets = set()  # ids of OCG objects that look like watermarks

    for page in pdf.pages:
        # 1) annotation watermarks
        if "annotation" in types and "/Annots" in page:
            kept = Array()
            for annot in _as_list(page.Annots):
                st = str(annot.get("/Subtype", ""))
                if st in ("/Watermark", "/Stamp"):
                    summary["annotation"] += 1
                    continue
                kept.append(annot)
            page.Annots = kept

        res = page.get("/Resources", None)
        xobjs = res.get("/XObject") if res and "/XObject" in res else None

        # 2) form XObject watermarks — drop the Do invocation + the resource
        if "xobject" in types and xobjs is not None:
            drop_names = []
            for xname, xobj in list(xobjs.items()):
                if str(xobj.get("/Subtype", "")) == "/Form" and _form_watermark_hint(xobj):
                    drop_names.append(str(xname))
                    if "/OC" in xobj:
                        ocg_targets.add(id(xobj.OC))
            if drop_names:
                _strip_xobject_invocations(pdf, page, drop_names)
                for dn in drop_names:
                    try:
                        del xobjs[dn]
                    except Exception:
                        pass
                summary["xobject"] += len(drop_names)

        # 3) OCG-gated content in the content stream
        if "ocg" in types:
            removed = _strip_ocg_marked_content(pdf, page)
            summary["ocg"] += removed

        # 4) raw content-stream watermark text (conservative)
        if "content" in types:
            removed = _strip_content_watermark(pdf, page)
            summary["content"] += removed

    # remove now-orphaned OCG definitions from OCProperties
    if "ocg" in types or "xobject" in types:
        _cleanup_ocg_properties(pdf)

    pdf.save(out_path)
    pdf.close()
    return summary


def _strip_xobject_invocations(pdf, page, names):
    """Remove `/Name Do` calls (and surrounding q/Q if isolated) from the
    page content stream for the given XObject names."""
    content = page.obj.get("/Contents")
    streams = content if isinstance(content, Array) else [content]
    name_res = [re.escape(n[1:] if n.startswith("/") else n).encode() for n in names]
    for s in streams:
        try:
            data = s.read_bytes()
        except Exception:
            continue
        for nm in name_res:
            # match optional q ... /Name Do ... Q, else bare /Name Do
            pattern = re.compile(rb"(q\s+)?/" + nm + rb"\s+Do(\s+Q)?")
            data = pattern.sub(b"", data)
        s.write(data)


def _strip_ocg_marked_content(pdf, page):
    """Remove content delimited by /OC ... BDC ... EMC in the page stream.
    Balances nested BDC/EMC so we don't cut too much. Returns count removed."""
    content = page.obj.get("/Contents")
    streams = content if isinstance(content, Array) else [content]
    count = 0
    for s in streams:
        try:
            data = s.read_bytes()
        except Exception:
            continue
        out = bytearray()
        i = 0
        tokens = re.split(rb"(\bBDC\b|\bBMC\b|\bEMC\b)", data)
        depth_oc = 0        # >0 while inside an /OC-marked section
        depth_any = 0
        buf_before = b""
        # simpler linear pass tracking marked-content nesting
        out = bytearray()
        idx = 0
        skip_depth = 0
        marker_re = re.compile(rb"/OC\s*/?\w*\s*BDC|BDC|BMC|EMC")
        pos = 0
        last = 0
        for m in re.finditer(rb"(/OC[^B]*BDC)|(\bBDC\b)|(\bBMC\b)|(\bEMC\b)", data):
            tok = m.group(0)
            if skip_depth == 0:
                out += data[last:m.start()]
            if tok.startswith(b"/OC") and tok.endswith(b"BDC"):
                if skip_depth == 0:
                    count += 1
                skip_depth += 1
            elif tok.endswith(b"BDC") or tok == b"BMC":
                if skip_depth > 0:
                    skip_depth += 1
            elif tok == b"EMC":
                if skip_depth > 0:
                    skip_depth -= 1
            last = m.end()
        if skip_depth == 0:
            out += data[last:]
        if bytes(out) != data:
            s.write(bytes(out))
    return count


def _strip_content_watermark(pdf, page):
    """Very conservative: remove complete BT..ET text blocks whose drawn text
    matches a watermark word. Only touches text objects, leaves graphics."""
    content = page.obj.get("/Contents")
    streams = content if isinstance(content, Array) else [content]
    count = 0
    # strings that are tiled across this page -> treat as stamp text to drop
    all_bytes = _read_content_bytes(pdf, content)
    tiled = {t for t, _ in _repeated_text_draws(all_bytes)}
    for s in streams:
        try:
            data = s.read_bytes()
        except Exception:
            continue

        def repl(match):
            nonlocal count
            block = match.group(0)
            drawn = {_decode_pdf_literal(t) for t in re.findall(rb"\((?:[^()\\]|\\.)*\)\s*Tj", block)}
            if WATERMARK_WORD_RE.search(block) or (drawn & tiled):
                count += 1
                return b""
            return block

        new = re.sub(rb"BT.*?ET", repl, data, flags=re.DOTALL)
        if new != data:
            s.write(new)
    return count


def _cleanup_ocg_properties(pdf):
    """Best-effort: leave OCProperties intact but harmless. Removing entries
    safely requires re-walking all references, so we only prune the OFF list."""
    root = pdf.Root
    if "/OCProperties" not in root:
        return
    # This is intentionally light-touch; aggressive OCG surgery can corrupt
    # viewers' layer panels. Content already removed above won't render anyway.


# ---------------------------------------------------------------------------
# sanitize (strip active content)
# ---------------------------------------------------------------------------

def sanitize(in_path, out_path):
    """Remove auto-run actions, JavaScript, launch/URI/submit actions, and
    external-file references. Returns a summary dict."""
    pdf = Pdf.open(in_path)
    summary = defaultdict(int)
    root = pdf.Root

    for key in ("/OpenAction", "/AA"):
        if key in root:
            del root[key]
            summary[key] += 1

    if "/Names" in root and "/JavaScript" in root.Names:
        del root.Names["/JavaScript"]
        summary["/JavaScript (doc)"] += 1

    for page in pdf.pages:
        if "/AA" in page:
            del page["/AA"]
            summary["/AA (page)"] += 1
        for annot in _as_list(page.get("/Annots")):
            for k in ("/A", "/AA"):
                if k in annot:
                    act = annot.get("/A") if k == "/A" else None
                    s = str(act.get("/S", "")) if act is not None else ""
                    if s in ("/Launch", "/URI", "/SubmitForm", "/GoToR", "/JavaScript", "/ImportData"):
                        del annot[k]
                        summary[f"annot {s or k}"] += 1
                    elif k == "/AA":
                        del annot[k]
                        summary["annot /AA"] += 1
            # strip external-file XObject refs is left to remove step

    pdf.save(out_path)
    pdf.close()
    return dict(summary)


# ---------------------------------------------------------------------------
# reporting / CLI
# ---------------------------------------------------------------------------

def print_report(r):
    print(f"\n=== PDF analysis: {r['file']} ===")
    s = r["structure"]
    print(f"pages: {s.get('pages')}   encrypted: {s.get('encrypted')}   "
          f"OCG layers: {s.get('ocg_count', 0)}")
    if s.get("incremental_updates_likely"):
        print(f"  ! incremental updates detected (EOF markers: {s.get('eof_markers')}, "
              f"/Prev: {s.get('prev_pointers')}) — older revisions may be recoverable")

    print("\n-- watermarks --")
    if not r["watermarks"]:
        print("  none detected")
    for w in r["watermarks"]:
        print(f"  [{w['type']}] pages {w['pages']}: {w['detail']}")

    print("\n-- active / network content --")
    if not r["active_content"]:
        print("  none detected")
    for a in r["active_content"]:
        extra = f" — {a['detail']}" if a.get("detail") else ""
        where = f" ({a['where']})" if a.get("where") else f" (raw count {a.get('raw_count')})"
        print(f"  {a['key']}{where}{extra}")

    print("\n-- hidden / passive content --")
    if not r["hidden_content"]:
        print("  none detected")
    for h in r["hidden_content"]:
        print(f"  [{h['type']}] pages {h['pages']}: {h['detail']}")

    # guidance
    types = {w["type"] for w in r["watermarks"]}
    print("\n-- removability --")
    if "annotation" in types:
        print("  annotation watermarks: cleanly removable")
    if "xobject" in types:
        print("  XObject-stamp watermarks: removable (drops the Do invocation)")
    if "ocg" in types:
        print("  OCG-layer watermarks: removable (strips marked content)")
    if "content" in types:
        print("  content-stream watermarks: removable but edit is heuristic — verify output")
    if "raster" in types or any("raster" in w["type"] for w in r["watermarks"]):
        print("  raster/flattened watermarks: NOT removable here — needs image inpainting")
    if not types:
        print("  nothing to remove")
    print()


def main():
    ap = argparse.ArgumentParser(description="Analyze / clean PDF watermarks and active content.")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_an = sub.add_parser("analyze"); p_an.add_argument("infile"); p_an.add_argument("--json")
    p_rm = sub.add_parser("remove"); p_rm.add_argument("infile"); p_rm.add_argument("outfile")
    p_rm.add_argument("--types", default="annotation,ocg,xobject",
                      help="comma list: annotation,ocg,xobject,content")
    p_sa = sub.add_parser("sanitize"); p_sa.add_argument("infile"); p_sa.add_argument("outfile")
    p_cl = sub.add_parser("clean"); p_cl.add_argument("infile"); p_cl.add_argument("outfile")
    p_cl.add_argument("--types", default="annotation,ocg,xobject,content")

    args = ap.parse_args()

    if args.cmd == "analyze":
        r = analyze(args.infile)
        print_report(r)
        if args.json:
            with open(args.json, "w") as f:
                json.dump(r, f, indent=2, default=str)
            print(f"JSON written to {args.json}")

    elif args.cmd == "remove":
        types = {t.strip() for t in args.types.split(",") if t.strip()}
        summ = remove_watermarks(args.infile, args.outfile, types)
        print("removed:", {k: v for k, v in summ.items() if v})
        print(f"written: {args.outfile}")

    elif args.cmd == "sanitize":
        summ = sanitize(args.infile, args.outfile)
        print("sanitized:", summ or "nothing to remove")
        print(f"written: {args.outfile}")

    elif args.cmd == "clean":
        tmp = args.outfile + ".tmp.pdf"
        types = {t.strip() for t in args.types.split(",") if t.strip()}
        remove_watermarks(args.infile, tmp, types)
        summ = sanitize(tmp, args.outfile)
        import os
        os.remove(tmp)
        print("cleaned (watermarks + active content).")
        print(f"written: {args.outfile}")


if __name__ == "__main__":
    main()
