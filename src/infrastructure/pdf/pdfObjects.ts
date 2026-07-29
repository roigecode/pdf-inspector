/**
 * pdf-lib object-graph helpers.
 *
 * pdf-lib models PDF streams as PDFStream (which *has* a dict) rather than a
 * PDFDict subclass, so a typed lookup for PDFDict throws on every image/form
 * XObject. Always normalize through here instead.
 */
import { PDFDict, PDFObject, PDFStream } from "pdf-lib";

/** Return the dictionary view of any PDF object that carries one. */
export function asPDFDict(obj: PDFObject | undefined | null): PDFDict | undefined {
  if (!obj) return undefined;
  if (obj instanceof PDFDict) return obj;
  if (obj instanceof PDFStream) return obj.dict;
  return undefined;
}
