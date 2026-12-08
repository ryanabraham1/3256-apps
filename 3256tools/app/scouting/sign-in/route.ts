import "server-only";
import { NextResponse } from "next/server";
import { getWorkUser } from "@/lib/work-auth";
import { isScoutingState, scoutingReturnUrl, signScoutingToken } from "@/lib/scouting-sign-in";

// The scouting app sends people here to sign in. The proxy has already sent anyone
// without a Google session through /login (which comes back here), so by now we only
// check team access, then return a signed token in the URL fragment (never sent to a
// server, so it stays out of logs).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const secret = process.env.SCOUTING_SIGN_IN_SECRET;
  const origins = process.env.SCOUTING_APP_URL;
  const back = scoutingReturnUrl(url.searchParams.get("return"), origins ?? "");
  const state = url.searchParams.get("state");
  if (!secret || secret.length < 32 || !origins) return text("Scouting sign-in isn't set up yet.", 503);
  if (!back || !isScoutingState(state)) return text("This sign-in link isn't valid.", 400);

  const user = await getWorkUser();
  if (!user) {
    back.hash = new URLSearchParams({ error: "access", state }).toString();
    return redirect(back);
  }
  const token = signScoutingToken(secret, {
    name: user.name,
    email: user.email,
    lead: user.scoutingLead,
    state,
  });
  back.hash = new URLSearchParams({ token, state }).toString();
  return redirect(back);
}

function redirect(to: URL) {
  const res = NextResponse.redirect(to, 303);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

function text(body: string, status: number) {
  return new NextResponse(body, { status, headers: { "Cache-Control": "private, no-store" } });
}
