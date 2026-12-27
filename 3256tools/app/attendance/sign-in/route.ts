import "server-only";
import { getWorkUser } from "@/lib/work-auth";
import { isSignInState, signInReturnUrl } from "@/lib/app-sign-in";
import { plainText, sendBack } from "@/lib/app-sign-in-response";
import { signAttendanceToken } from "@/lib/attendance-sign-in";

// The attendance app sends people here to sign in. The proxy has already sent anyone
// without a Google session through /login (which comes back here), so by now we only
// check they're an attendance lead. The token goes back in the query, because the
// attendance app checks it on its server; it only works for 2 minutes, and only in the
// browser that started this sign-in (the state matches a cookie there).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const secret = process.env.ATTENDANCE_SIGN_IN_SECRET;
  const origins = process.env.ATTENDANCE_APP_URL;
  const back = signInReturnUrl(url.searchParams.get("return"), origins ?? "");
  const state = url.searchParams.get("state");
  if (!secret || secret.length < 32 || !origins) return plainText("Attendance sign-in isn't set up yet.", 503);
  if (!back || !isSignInState(state)) return plainText("This sign-in link isn't valid.", 400);

  const lead = (await getWorkUser())?.attendanceLead;
  back.search = new URLSearchParams(
    lead ? { token: signAttendanceToken(secret, { lead, state }), state } : { error: "access", state },
  ).toString();
  return sendBack(back);
}
