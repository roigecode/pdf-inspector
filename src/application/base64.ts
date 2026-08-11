/**
 * Uint8Array -> base64 without Node's Buffer (the use cases run in a web
 * worker now). Chunked String.fromCharCode keeps the argument spread under
 * the engine's call-stack limit; btoa exists in window and worker scopes.
 */
export function bytesToBase64(u8: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < u8.length; i += CHUNK) {
    bin += String.fromCharCode(...u8.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}
