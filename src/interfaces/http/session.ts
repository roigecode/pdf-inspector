/**
 * Auth session helpers — edge-safe (Web Crypto only), usable from both the
 * proxy (request gate) and the auth route handlers (login/logout).
 *
 * Session = HMAC-signed expiry timestamp: `${exp}.${hmac(exp)}`. No server
 * state; the cookie is the session. Credentials come from env:
 *   AUTH_USERNAME / AUTH_PASSWORD  (login pair; dev defaults admin/pdf-inspector)
 *   AUTH_SECRET                    (signing key; defaults derived from the pair)
 */

export const SESSION_COOKIE = "pdfi_session";
export const SESSION_TTL_MS = 7 * 24 * 3600 * 1000; // 7 days

const encoder = new TextEncoder();

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function expectedUsername(): string {
  return process.env.AUTH_USERNAME ?? "admin";
}

export function expectedPassword(): string {
  return process.env.AUTH_PASSWORD ?? "pdf-inspector";
}

export function authSecret(): string {
  return process.env.AUTH_SECRET ?? `pdfi:${expectedUsername()}:${expectedPassword()}`;
}

export async function createSessionToken(): Promise<string> {
  const exp = String(Date.now() + SESSION_TTL_MS);
  return `${exp}.${await hmacSha256Hex(authSecret(), exp)}`;
}

export async function verifySessionToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const exp = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  const expected = await hmacSha256Hex(authSecret(), exp);
  if (expected.length !== sig.length) return false;
  let diff = 0; // constant-time compare
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

/** Timing-safe credential check: compare digests, never raw strings. */
export async function credentialsMatch(username: unknown, password: unknown): Promise<boolean> {
  const [uGiven, pGiven, uWant, pWant] = await Promise.all([
    sha256Hex(String(username ?? "")),
    sha256Hex(String(password ?? "")),
    sha256Hex(expectedUsername()),
    sha256Hex(expectedPassword()),
  ]);
  return uGiven === uWant && pGiven === pWant;
}
