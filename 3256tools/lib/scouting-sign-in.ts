// Sign-in tokens for the scouting app (app/scouting/sign-in), signed with
// SCOUTING_SIGN_IN_SECRET. Scouting's `tools-sign-in` Edge Function checks the same
// signature (supabase/functions/_shared/toolsSignInToken.ts there).
import { readToken, signToken } from "./app-sign-in.ts";

export type ScoutingClaim = {
  /** Member name to scout as. */
  name: string;
  email: string;
  /** May open the scouting lead dashboard. */
  lead: boolean;
  /** The scouting device's sign-in attempt, echoed back so it can match the reply. */
  state: string;
};

export const signScoutingToken = (secret: string, claim: ScoutingClaim, nowS?: number) =>
  signToken(secret, "scouting", claim, nowS);
/** Test helper mirroring the scouting side's check. */
export const readScoutingToken = (secret: string, token: string, nowS?: number) =>
  readToken(secret, "scouting", token, nowS);
