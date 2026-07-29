import type { StreamEvent } from "@/domain/watermark/events";

/**
 * POST multipart/form-data and parse the `application/x-ndjson` response
 * incrementally — one JSON object per line, dispatched as it arrives.
 */
export async function streamNdjson(
  url: string,
  form: FormData,
  onEvent: (e: StreamEvent) => void,
): Promise<void> {
  const res = await fetch(url, { method: "POST", body: form });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
  const tail = buf.trim();
  if (tail) onEvent(JSON.parse(tail));
}

/** Build the multipart body every endpoint shares: file + JSON params. */
export function pdfForm(fileName: string, bytes: Uint8Array, params: unknown): FormData {
  const form = new FormData();
  form.append("file", new Blob([bytes.slice().buffer], { type: "application/pdf" }), fileName);
  form.append("params", JSON.stringify(params));
  return form;
}
