import { test } from "node:test";
import assert from "node:assert/strict";
import { SIGN_IN_TOKEN_TTL_S } from "../lib/app-sign-in.ts";
import { readAttendanceToken, signAttendanceToken } from "../lib/attendance-sign-in.ts";
import { signScoutingToken } from "../lib/scouting-sign-in.ts";
import { fakeDb, loadApp } from "./fake-db.mjs";

const secret = "s".repeat(40);
const state = "s".repeat(20);
const now = 1_800_000_000;

test("attendance tokens carry the lead's roster, expire, and reject tampering", () => {
  const token = signAttendanceToken(secret, { lead: "Fab", state }, now);
  const claim = readAttendanceToken(secret, token, now);
  assert.equal(claim.lead, "Fab");
  assert.equal(claim.state, state);
  assert.equal(readAttendanceToken(secret, token, now + SIGN_IN_TOKEN_TTL_S + 1), null);
  assert.equal(readAttendanceToken("x".repeat(40), token, now), null);
  const forged = Buffer.from(JSON.stringify({ ...claim, lead: "all" })).toString("base64url");
  assert.equal(readAttendanceToken(secret, `${forged}.${token.split(".")[1]}`, now), null);
});

test("a scouting token is no use to the attendance app", () => {
  const token = signScoutingToken(secret, { name: "Ada", email: "ada@example.com", lead: true, state }, now);
  assert.equal(readAttendanceToken(secret, token, now), null);
});

async function signIn(user, params = {}, env = {}) {
  const { GET } = loadApp("app/attendance/sign-in/route.ts", {
    "server-only": {},
    "@/lib/work-auth": { getWorkUser: async () => user },
  }, {
    Buffer,
    URLSearchParams,
    process: { env: { ATTENDANCE_SIGN_IN_SECRET: secret, ATTENDANCE_APP_URL: "https://attend.example.com", ...env } },
  });
  const query = new URLSearchParams({ return: "https://attend.example.com/auth/tools", state, ...params });
  return GET(new Request(`https://tools.example/attendance/sign-in?${query}`));
}

test("only attendance leads get a token", async () => {
  const lead = await signIn({ attendanceLead: "Design" });
  assert.equal(lead.status, 303);
  const to = new URL(lead.headers.get("location"));
  assert.equal(`${to.origin}${to.pathname}`, "https://attend.example.com/auth/tools");
  assert.equal(readAttendanceToken(secret, to.searchParams.get("token")).lead, "Design");

  // On the team but not a lead (even an admin), and not on the team at all.
  for (const user of [{ role: "admin", attendanceLead: null }, null]) {
    const back = new URL((await signIn(user)).headers.get("location")).searchParams;
    assert.equal(back.get("token"), null);
    assert.equal(back.get("error"), "access");
    assert.equal(back.get("state"), state);
  }
});

test("attendance sign-in refuses other sites, bad links and a missing setup", async () => {
  const lead = { attendanceLead: "all" };
  assert.equal((await signIn(lead, { return: "https://evil.example.com/auth/tools" })).status, 400);
  assert.equal((await signIn(lead, { state: "short" })).status, 400);
  assert.equal((await signIn(lead, {}, { ATTENDANCE_SIGN_IN_SECRET: "too-short" })).status, 503);
  assert.equal((await signIn(lead, {}, { ATTENDANCE_APP_URL: "" })).status, 503);
});

test("only admins set attendance leads, and only to a real roster", async () => {
  const db = fakeDb({ work_access: [{ email: "ada@example.com", attendance_lead: null, scouting_lead: false }] });
  const actionsFor = (role) => loadApp("app/work-actions.ts", {
    "server-only": {},
    "next/cache": { revalidatePath() {} },
    "next/server": { after() {} },
    "@/lib/supabase": { supabaseAdmin: () => db },
    "@/lib/discord-notify": {},
    "@/lib/work-updates": {},
    "@/lib/work-auth": {
      requireWorkUser: async (write, admin) => {
        if (admin && role !== "admin") throw new Error("Only workspace admins can manage access and teams.");
        return { email: "admin@example.com", role };
      },
    },
  });
  const person = db.tables.work_access[0];
  assert.equal((await actionsFor("member").setAttendanceLead("ada@example.com", "all")).ok, false);
  assert.equal(person.attendance_lead, null);
  const { setAttendanceLead, setScoutingLead } = actionsFor("admin");
  assert.equal((await setAttendanceLead("Ada@example.com", "Fab")).ok, true);
  assert.equal(person.attendance_lead, "Fab");
  assert.equal(person.scouting_lead, false);
  assert.equal((await setAttendanceLead("ada@example.com", "Robots")).ok, false);
  assert.equal(person.attendance_lead, "Fab");
  assert.equal((await setAttendanceLead("nobody@example.com", "Fab")).ok, false);
  assert.equal((await setScoutingLead("ada@example.com", true)).ok, true);
  assert.equal(person.scouting_lead, true);
  assert.equal((await setAttendanceLead("ada@example.com", null)).ok, true);
  assert.equal(person.attendance_lead, null);
});
