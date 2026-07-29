/**
 * POST /api/auth/logout — clear the session cookie.
 */
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/interfaces/http/session";

export const runtime = "nodejs";

export async function POST(): Promise<Response> {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, maxAge: 0, path: "/" });
  return res;
}
