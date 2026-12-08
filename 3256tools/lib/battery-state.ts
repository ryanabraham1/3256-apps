import "server-only";
import { supabaseAdmin } from "./supabase";
import type { Battery, BatteryState } from "./types";

/**
 * Moves a battery between live states. Callers check access. Side effects:
 *  - always writes a `state_change` event
 *  - entering `charging` opens a `charge` event
 *  - leaving `charging` closes the open charge event; if the destination is
 *    `ready` the cycle count increments and an optional resting voltage is recorded
 * Shared by the battery pages (app/actions.ts) and the Discord /battery command.
 */
export async function changeBatteryState(
  batteryId: string,
  to: BatteryState,
  opts: { restingVoltage?: number; charger?: string } = {},
) {
  const db = supabaseAdmin();
  const { data: found, error: loadError } = await db.from("batteries").select("*").eq("id", batteryId).single();
  if (loadError || !found) throw new Error("Battery not found");
  const b = found as Battery;
  if (b.state === to) return;
  const now = new Date().toISOString();
  const patch: Partial<Battery> = { state: to, state_changed_at: now };
  const insertEvent = async (type: string, data: Record<string, unknown>) => {
    const { error } = await db.from("battery_events").insert({ battery_id: b.id, type, data, occurred_at: now });
    if (error) throw error;
  };

  if (b.state === "charging") {
    // close the most recent open charge event
    const { data: open } = await db
      .from("battery_events")
      .select("id, data")
      .eq("battery_id", b.id)
      .eq("type", "charge")
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (open && !(open.data as { ended_at?: string }).ended_at) {
      const data = { ...(open.data as object), ended_at: now } as Record<string, unknown>;
      if (to === "ready" && typeof opts.restingVoltage === "number") data.resting_voltage_after = opts.restingVoltage;
      await db.from("battery_events").update({ data }).eq("id", open.id);
    }
    if (to === "ready") patch.cycle_count = b.cycle_count + 1;
  }

  await insertEvent("state_change", { from: b.state, to });
  if (to === "charging") await insertEvent("charge", { started_at: now, ...(opts.charger ? { charger: opts.charger } : {}) });
  const { error } = await db.from("batteries").update(patch).eq("id", b.id);
  if (error) throw error;
}
