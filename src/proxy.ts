/**
 * Request gate (Next.js 16 "proxy" — the middleware successor).
 * Every page and API route requires a valid session cookie, except the login
 * page, the auth endpoints, build-static assets, and the icon/link-preview
 * card (social crawlers can't authenticate, and neither carries user data).
 * Public/ assets (sample PDF, pdf.js worker) stay behind auth — they carry
 * personal data.
 */
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/interfaces/http/session";

export async function proxy(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (await verifySessionToken(token)) return NextResponse.next();

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/((?!login|api/auth|_next/static|_next/image|opengraph-image|icon.png|favicon.ico).*)",
  ],
};
