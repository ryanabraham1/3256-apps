// tests/functions/match13-proxy.test.ts
import { beforeAll, describe, it, expect } from "vitest";
import { config } from "dotenv";
import { signedInClient } from "../db/seedHelpers";
config({ path: ".env.local" });

const BASE = `${process.env.VITE_SUPABASE_URL}/functions/v1/match13-proxy`;
const ANON = process.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
let headers: Record<string, string>;

describe("match13-proxy (deployed)", () => {
  beforeAll(async () => {
    const { token } = await signedInClient();
    headers = { Authorization: `Bearer ${token}`, apikey: ANON };
  }, 30000);

  it("refuses a caller that has not signed in", async () => {
    const res = await fetch(`${BASE}?year=2026`, { headers: { apikey: ANON } });
    expect(res.status).toBe(401);
  }, 30000);

  it("serves a season table (or degrades gracefully if match13 is down)", async () => {
    const res = await fetch(`${BASE}?year=2026`, { headers });
    // The function MUST never return a 5xx to the client.
    expect(res.status).toBe(200);
    const body = await res.json();
    if (body.available === false) return;
    expect(body.year).toBe(2026);
    expect(body.columns[0]).toBe("team");
    expect(body.teams.length).toBeGreaterThan(1000);
  }, 30000);

  it("rejects a malformed year with a 400", async () => {
    const res = await fetch(`${BASE}?year=abc`, { headers });
    expect(res.status).toBe(400);
  }, 30000);
});
