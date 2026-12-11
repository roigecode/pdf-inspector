/**
 * POST /api/auth/login — validate env-configured credentials, set the session cookie.
 */
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  authConfig,
  createSessionToken,
  credentialsMatch,
} from "@/interfaces/http/session";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  if (!authConfig()) {
    return NextResponse.json({ error: "auth not configured" }, { status: 503 });
  }
  if (!(await credentialsMatch(body.username, body.password))) {
    return NextResponse.json({ error: "invalid credentials" }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    path: "/",
  });
  return res;
}
