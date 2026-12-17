# PDF structure and watermark coverage

Reviewed 17 December 2026. PDF is a file format. The five planes in the app group related objects and rendering evidence. Their order is a reading aid. A PDF writer can arrange objects in a different physical order.

## Specification history

The original [Adobe PDF 1.0 manual](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.0.pdf) credits Tim Bienz and Richard Cohn. The [PDF Association archive](https://pdfa.org/resource/pdf-specification-archive/) links every Adobe edition, legacy errata, extension supplements and ISO replacements. The table follows those editions. The changes listed are the ones most relevant to this inspector.

| Edition | What to look for |
| --- | --- |
| [1.0](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.0.pdf) | Header, indirect objects, cross-reference table, trailer, catalog, page tree and drawing instructions |
| [1.1](https://pdfa.org/resource/pdf-specification-archive/) | Additional graphics and document features, including device-independent color |
| [1.2](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.2.pdf) | Marked content, interactive forms and linearized files |
| [1.3](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.3.pdf) | Logical structure, smooth shading and digital signatures |
| [1.4](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.4.pdf) | Transparency, soft masks, tagged PDF and metadata streams |
| [1.5](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.5_v6.pdf) | Object streams, cross-reference streams, hybrid references and optional content |
| [1.6](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.6.pdf) | Watermark annotations and their appearance streams |
| [1.7](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.7old.pdf), [ISO 32000-1:2008](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf) | Pagination artifact subtype Watermark. The archive also indexes Adobe extension levels 1, 3 and 5. |
| [ISO 32000-2:2017](https://www.iso.org/standard/63534.html) | First PDF 2.0 edition, now withdrawn |
| [ISO 32000-2:2020](https://pdfa.org/resource/iso-32000-2/) | Replacement PDF 2.0 edition. Consult the [living errata](https://pdf-issues.pdfa.org/32000-2-2020/) alongside the published text. |

The [current bundle](https://pdfa.org/sponsored-standards/) and [extensions index](https://pdfa.org/resource/pdf-specification-archive/) distinguish the base standard from extensions. ISO/TS 32001 and 32002 cover hashes and signatures, 32003 covers AES-GCM and [32004:2024](https://pdfa.org/resource/iso-ts-32004-integrity-protection/) covers integrity protection. ISO/TS 32005 addresses structure namespaces. ISO/TS 24064 and 32007 concern STEP and glTF RichMedia. PDF/A, PDF/X and PDF/UA impose additional constraints. This tool does not validate those profiles or preserve existing signatures.

## Reading the drawing

1. **File index.** Start with the header and the final `startxref`. Its integer locates the latest cross-reference table or stream. Follow `/Prev` for older revisions and account for hybrid `/XRefStm` entries. A compressed object's entry identifies a containing object stream and an ordinal. The app displays raw bytes and parsed object count. Its raw EOF count is a hint, not a revision parser.
2. **Page tree.** Follow `/Root` to the catalog and `/Pages` to a leaf. A page can inherit resources and boxes. An annotation can have a `/Rect` and separate `/AP` appearance.
3. **Resources.** Resource names have local scope. A `Do` operator may paint a Form with its own resources or an Image. A font encoding may map a single glyph code to multiple Unicode characters. The dictionary panes serialize the parser's representation. They show excerpts and up to 24 resource labels per category.
4. **Content stream.** Page content is one stream or an ordered array. The app shows a window of up to 512 bytes from one stream, preferring a supported match. A decoded offset is relative to that stream. Flate compression prevents a one-to-one mapping back to a byte interval in the file. Byte matching covers simple literal and hex text and literal text arrays. PDF.js may decode text for which no exact byte match is available.
5. **Page output.** PDF.js composites a page. The preview marks up to 250 reported text rectangles. Its hex view shows the final 256 file bytes. Image-only pages do not establish that a watermark exists.

See the corrections to [clause 7](https://pdf-issues.pdfa.org/32000-2-2020/clause07.html) on syntax, [8](https://pdf-issues.pdfa.org/32000-2-2020/clause08.html) on graphics, [9](https://pdf-issues.pdfa.org/32000-2-2020/clause09.html) on text, [12](https://pdf-issues.pdfa.org/32000-2-2020/clause12.html) on annotations and [14](https://pdf-issues.pdfa.org/32000-2-2020/clause14.html) on marked content.

## Two removal experiments

Run `npm run build && npx playwright test tests/e2e/blueprint.spec.ts`. The tests create their own PDFs, perform edits in Chromium, download the result and render at 144 dpi with PDF.js. Both require the marked render to differ from the reference and the cleaned RGBA buffer to equal it byte for byte. They separately compare extracted text.

| Case | Evidence | Scope |
| --- | --- | --- |
| Graphics-only pagination watermark | [ISO 32000-1 §14.8.2.2.2, Table 330](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=584) defines `/Subtype /Watermark` on a `/Pagination` artifact. The fixture has both an inline property dictionary and a named resource, nested marked content, a normal header and a comment. | Remove balanced, explicitly tagged spans in page streams. Skip streams with inline images. A producer can mislabel content or change graphics state outside the span, so inspect the comparison. |
| PDF Inspector vector output | The app wraps the original operators between groups of per-glyph text and dot commands. Producer, creator, tile syntax, page-specific resource names and dot syntax identify the layout. | Restore the enclosed body when the full outer layout matches. Clear the Info dictionary's `/WatermarkID` after recovery across all pages. The fixture includes several original streams. This is specific to this writer. |

Pixel equality at one scale does not prove identical file bytes, accessibility, signatures or the absence of prior copies. General edits may leave unused objects in the file. Never use this tool for confidential redaction.

## What remains difficult

- A nested Form, pattern, soft mask, Type 3 glyph, annotation appearance or transparency group can draw a mark without text. Editing a shared resource can change unrelated pages. A general solution needs a resource-scoped traversal, per-use attribution and a comparison against an authorized reference.
- Ordinary optional content may hold legitimate artwork. The inspector leaves it unchecked. Invisible text can be OCR. The inspector reports rendering modes 3 and 7 without treating every such run as a tracer.
- Embedded IDs can also live in XMP, custom dictionaries, attachments or older revisions. Removing visible artwork does not establish that those channels are clear.
- [FontCode](https://www.cs.columbia.edu/cg/fontcode/) encodes information in glyph shape while preserving text. Text extraction misses that signal. Replacing fonts may change layout and cannot reconstruct an unknown original font.
- [Dekel et al.](https://research.google/pubs/on-the-effectiveness-of-visible-watermarks/) estimate consistent marks across image collections. That result requires shared evidence across images. It gives no single-image guarantee. Even with a known blend model, a pixel obeys `y = round((1-a)x + am)`. At `a = 1` every source value gives the same output. At lower opacity rounding can still merge distinct values. JPEG adds another loss. A flattened page therefore has no general lossless inverse. The app leaves these pixels intact.
