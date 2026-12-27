// Sign-in tokens for the attendance app (app/attendance/sign-in), signed with
// ATTENDANCE_SIGN_IN_SECRET. That app checks the same signature
// (attend/src/lib/tools-token.ts).
import { readToken, signToken } from "./app-sign-in.ts";
import type { AttendanceLead } from "./attendance-leads.ts";

export type AttendanceClaim = {
  /** Whose attendance they see and manage. */
  lead: AttendanceLead;
  /** The browser's sign-in attempt, echoed back so the attendance app can match the reply. */
  state: string;
};

export const signAttendanceToken = (secret: string, claim: AttendanceClaim, nowS?: number) =>
  signToken(secret, "attendance", claim, nowS);
/** Test helper mirroring the attendance side's check. */
export const readAttendanceToken = (secret: string, token: string, nowS?: number) =>
  readToken(secret, "attendance", token, nowS);
