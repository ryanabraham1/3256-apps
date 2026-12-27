import "server-only";
import { getWorkUser } from "@/lib/work-auth";
import { isSignInState, signInReturnUrl } from "@/lib/app-sign-in";
import { plainText, sendBack } from "@/lib/app-sign-in-response";
import { signScoutingToken } from "@/lib/scouting-sign-in";

// The scouting app sends people here to sign in. The proxy has already sent anyone
// without a Google session through /login (which comes back here), so by now we only
// check team access, then return a signed token in the URL fragment (never sent to a
// server, so it stays out of logs).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const secret = process.env.SCOUTING_SIGN_IN_SECRET;
  const origins = process.env.SCOUTING_APP_URL;
  const back = signInReturnUrl(url.searchParams.get("return"), origins ?? "");
  const state = url.searchParams.get("state");
  if (!secret || secret.length < 32 || !origins) return plainText("Scouting sign-in isn't set up yet.", 503);
  if (!back || !isSignInState(state)) return plainText("This sign-in link isn't valid.", 400);

  const user = await getWorkUser();
  if (!user) {
    back.hash = new URLSearchParams({ error: "access", state }).toString();
    return sendBack(back);
  }
  const token = signScoutingToken(secret, {
    name: user.name,
    email: user.email,
    lead: user.scoutingLead,
    state,
  });
  back.hash = new URLSearchParams({ token, state }).toString();
  return sendBack(back);
}
