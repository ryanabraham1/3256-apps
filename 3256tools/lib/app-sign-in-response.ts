import "server-only";
import { NextResponse } from "next/server";

// Replies for the other apps' sign-in routes: never cached, and the token's address
// never goes out as a referrer.
export function sendBack(to: URL) {
  const res = NextResponse.redirect(to, 303);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

export function plainText(body: string, status: number) {
  return new NextResponse(body, { status, headers: { "Cache-Control": "private, no-store" } });
}
