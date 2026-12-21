import "server-only";
import { supabaseAdmin } from "./supabase";
import type { Battery, BatteryState } from "./types";

const DAY_MS = 86_400_000;
/** How far a queued change may trail the battery's last move and still count: sending takes time. */
const SLACK_MS = 30_000;

/**
 * When a change was made. One queued offline says how many milliseconds ago that was rather than
 * the time, so a phone with a wrong clock is still right. Never in the future or over 30 days back.
 */
export function madeAt(msAgo = 0): string {
  return new Date(Date.now() - Math.min(Math.max(msAgo, 0), 30 * DAY_MS)).toISOString();
}

/**
 * Moves a battery between live states. Callers check access. Side effects:
 *  - always writes a `state_change` event
 *  - entering `charging` opens a `charge` event
 *  - leaving `charging` closes the open charge event; if the destination is
 *    `ready` the cycle count increments and an optional resting voltage is recorded
 * Shared by the battery pages (app/actions.ts) and the Discord /battery command.
 *
 * `at` is when the move was made, from madeAt(). Returns false, changing nothing, when the battery
 * was moved again after that: a change sent late from the offline queue must not undo a newer one.
 */
export async function changeBatteryState(
  batteryId: string,
  to: BatteryState,
  opts: { restingVoltage?: number; charger?: string; at?: string } = {},
): Promise<boolean> {
  const db = supabaseAdmin();
  const { data: found, error: loadError } = await db.from("batteries").select("*").eq("id", batteryId).maybeSingle();
  if (loadError) throw loadError;
  if (!found) throw new Error("Battery not found");
  const b = found as Battery;
  if (b.state === to) return true;
  const last = Date.parse(b.state_changed_at);
  if (opts.at && Date.parse(opts.at) < last - SLACK_MS) return false;
  const now = opts.at ? new Date(Math.max(Date.parse(opts.at), last)).toISOString() : new Date().toISOString();
  const patch: Partial<Battery> = { state: to, state_changed_at: now };
  const insertEvent = async (type: string, data: Record<string, unknown>) => {
    const { error } = await db.from("battery_events").insert({ battery_id: b.id, type, data, occurred_at: now });
    if (error) throw error;
  };

  if (b.state === "charging") {
    // close the most recent open charge event
    const { data: open, error: openError } = await db
      .from("battery_events")
      .select("id, data")
      .eq("battery_id", b.id)
      .eq("type", "charge")
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (openError) throw openError;
    if (open && !(open.data as { ended_at?: string }).ended_at) {
      const data = { ...(open.data as object), ended_at: now } as Record<string, unknown>;
      if (to === "ready" && typeof opts.restingVoltage === "number") data.resting_voltage_after = opts.restingVoltage;
      const { error: closeError } = await db.from("battery_events").update({ data }).eq("id", open.id);
      if (closeError) throw closeError;
    }
    if (to === "ready") patch.cycle_count = b.cycle_count + 1;
  }

  await insertEvent("state_change", { from: b.state, to });
  if (to === "charging") await insertEvent("charge", { started_at: now, ...(opts.charger ? { charger: opts.charger } : {}) });
  const { error } = await db.from("batteries").update(patch).eq("id", b.id);
  if (error) throw error;
  return true;
}
