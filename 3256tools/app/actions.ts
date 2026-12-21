"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase";
import { requireWorkUser, SIGN_IN_FIRST, workAuthClient } from "@/lib/work-auth";
import { irTierFor, statusForTier } from "@/lib/health";
import { changeBatteryState, madeAt } from "@/lib/battery-state";
import { fromPacific } from "@/lib/format";
import {
  DEFAULT_SETTINGS,
  type Battery,
  type BatteryState,
  type BatteryStatus,
  BEAK_STATUSES,
  type BeakStatus,
  type BeakTestData,
  CBA_MODES,
  type CbaMode,
  type CbaTestData,
  type IncidentData,
  type IrTier,
  type LoadTestData,
  type Settings,
  type UsageData,
} from "@/lib/types";

/** `retry`: signed out, or the database was briefly unreachable, so the same change can work later. */
type Result<T = void> = { ok: true; data?: T } | { ok: false; error: string; retry?: boolean };

async function guard() {
  await requireWorkUser(true);
}

function refresh() {
  revalidatePath("/", "layout");
}

async function loadSettings(): Promise<Settings> {
  const { data } = await supabaseAdmin().from("settings").select("*").eq("id", 1).maybeSingle();
  return { ...DEFAULT_SETTINGS, ...((data as Partial<Settings>) ?? {}) };
}

async function loadBattery(id: string): Promise<Battery> {
  const { data, error } = await supabaseAdmin().from("batteries").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Battery not found");
  return data as Battery;
}

/** One more cycle on a battery, without losing one that's counted at the same moment. */
async function addCycle(batteryId: string) {
  for (let tries = 0; tries < 5; tries++) {
    const { cycle_count } = await loadBattery(batteryId);
    const { data, error } = await supabaseAdmin()
      .from("batteries")
      .update({ cycle_count: cycle_count + 1 })
      .eq("id", batteryId)
      .eq("cycle_count", cycle_count)
      .select("id");
    if (error) throw error;
    if (data.length) return;
  }
  throw new Error("other people are changing this battery");
}

async function insertEvent(batteryId: string, type: string, data: Record<string, unknown>, occurredAt?: string) {
  await insertEvents(batteryId, [{ type, data }], occurredAt);
}
/** Saves all of them or none. */
async function insertEvents(batteryId: string, events: { type: string; data: object }[], occurredAt = new Date().toISOString()) {
  const { error } = await supabaseAdmin()
    .from("battery_events")
    .insert(events.map((e) => ({ battery_id: batteryId, ...e, occurred_at: occurredAt })));
  if (error) throw error;
}

/**
 * Moves a battery once its reading is saved, unless it has been moved again since `at`. A failure is
 * reported but never retried by the offline queue, which would save the reading a second time.
 */
async function thenMove(b: Battery, to: BatteryState, at: string) {
  try {
    await changeBatteryState(b.id, to, { at });
  } catch (e) {
    throw new Error(`Saved, but ${b.name} wasn't moved (${messageOf(e)}). Move it by hand.`);
  }
}

function num(v: FormDataEntryValue | null | undefined): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
/** "10:55" (mm:ss) or "10.9" (minutes) → fractional minutes. */
function parseDuration(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const m = /^(\d+):([0-5]?\d)$/.exec(v);
  if (m) return Math.round((Number(m[1]) + Number(m[2]) / 60) * 100) / 100;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error("Time should be mm:ss or minutes");
  return n;
}
function str(v: FormDataEntryValue | null | undefined): string | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v).trim();
  return s === "" ? undefined : s;
}

/** When this form was filled in: now, unless it waited in the offline queue (components/offline.tsx). */
const formTime = (form: FormData) => madeAt(num(form.get("queued_ms_ago")));

function messageOf(e: unknown): string {
  if (isTemporary(e)) return "The database didn't answer. Try again in a minute.";
  return e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : String(e);
}
/** A database error that isn't about the change itself: no answer (no code), no connection, overloaded or restarting. */
function isTemporary(e: unknown): boolean {
  if (e instanceof Error || typeof e !== "object" || !e) return false;
  return /^$|^(08|40|53|57)|^PGRST00/.test(String((e as { code?: string }).code ?? ""));
}
function wrap<T>(fn: () => Promise<T>): Promise<Result<T>> {
  return fn()
    .then((data) => ({ ok: true as const, data }))
    .catch((e: unknown) => {
      const error = messageOf(e);
      return { ok: false as const, error, ...(error === SIGN_IN_FIRST || isTemporary(e) ? { retry: true } : {}) };
    });
}

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

/** Move a battery between live states (side effects in lib/battery-state.ts). */
export async function moveState(
  batteryId: string,
  to: BatteryState,
  { queuedMsAgo, ...opts }: { restingVoltage?: number; charger?: string; queuedMsAgo?: number } = {},
): Promise<Result> {
  return wrap(async () => {
    await guard();
    if (!(await changeBatteryState(batteryId, to, { ...opts, at: madeAt(queuedMsAgo) })))
      throw new Error("Someone moved the battery again after that, so it stays where they put it.");
    refresh();
  });
}

/** FormData flavour of moveState so it can sit in the offline outbox. */
export async function moveStateForm(batteryId: string, form: FormData): Promise<Result> {
  const to = str(form.get("to")) as BatteryState | undefined;
  if (!to) return { ok: false, error: "Missing state" };
  return moveState(batteryId, to, {
    restingVoltage: num(form.get("resting_voltage")),
    charger: str(form.get("charger")),
    queuedMsAgo: num(form.get("queued_ms_ago")),
  });
}

/** FormData flavour of setStatus for the offline outbox. */
export async function setStatusForm(batteryId: string, form: FormData): Promise<Result> {
  const to = str(form.get("to")) as BatteryStatus | undefined;
  if (!to) return { ok: false, error: "Missing status" };
  return setStatus(batteryId, to, str(form.get("reason")), num(form.get("queued_ms_ago")));
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

export async function logUsage(batteryId: string, form: FormData): Promise<Result> {
  return wrap(async () => {
    await guard();
    const b = await loadBattery(batteryId);
    const rating = num(form.get("driver_rating"));
    if (!rating || rating < 1 || rating > 5) throw new Error("Driver rating (1–5) is required");
    const data: UsageData = {
      context: (str(form.get("context")) as UsageData["context"]) ?? "practice",
      driver_rating: rating,
    };
    const ml = str(form.get("match_label"));
    if (ml) data.match_label = ml;
    const vb = num(form.get("voltage_before"));
    if (vb !== undefined) data.voltage_before = vb;
    const va = num(form.get("voltage_after"));
    if (va !== undefined) data.voltage_after = va;
    const dm = num(form.get("duration_min"));
    if (dm !== undefined) data.duration_min = dm;
    for (const k of ["charge_pct_before", "charge_pct_after", "ir_before_mohm", "ir_after_mohm"] as const) {
      const v = num(form.get(k));
      if (v !== undefined) data[k] = v;
    }
    const at = formTime(form);
    await insertEvent(b.id, "usage", data as unknown as Record<string, unknown>, at);
    // Coming off the robot → charging
    if (b.state === "in_robot" && form.get("stay") !== "1") await thenMove(b, "charging", at);
    refresh();
  });
}

export interface BeakResult {
  tier: IrTier;
  /** Status the reading implies, when it's a step down from the current one. */
  suggestedStatus: BatteryStatus | null;
}

function beakFromForm(form: FormData): BeakTestData {
  const v = num(form.get("voltage"));
  const ir = num(form.get("internal_resistance_mohm"));
  if (v === undefined || ir === undefined) throw new Error("Voltage and IR are required");
  const data: BeakTestData = { voltage: v, internal_resistance_mohm: ir };
  const pct = num(form.get("charge_pct"));
  if (pct !== undefined) data.charge_pct = pct;
  // Extra readings only a screen scan provides.
  const v1 = num(form.get("v1"));
  const v2 = num(form.get("v2"));
  if (v1 !== undefined) data.v1 = v1;
  if (v2 !== undefined) data.v2 = v2;
  const status = str(form.get("beak_status"));
  if (status && BEAK_STATUSES.includes(status as BeakStatus)) data.beak_status = status as BeakStatus;
  return data;
}

async function beakResult(b: Battery, data: BeakTestData): Promise<BeakResult> {
  const settings = await loadSettings();
  const tier = irTierFor(data.internal_resistance_mohm, settings);
  const implied = statusForTier(tier);
  const RANK: Record<BatteryStatus, number> = { active: 0, practice_only: 1, retired: 2 };
  return { tier, suggestedStatus: RANK[implied] > RANK[b.status] ? implied : null };
}

/**
 * Pre-match check: Beak reading tagged with the match, then (by default) the
 * battery goes into the robot. One sheet instead of Beak → Move.
 */
export async function logPreMatch(batteryId: string, form: FormData): Promise<Result<BeakResult>> {
  return wrap(async () => {
    await guard();
    const b = await loadBattery(batteryId);
    const data = beakFromForm(form);
    data.phase = "pre_match";
    const ml = str(form.get("match_label"));
    if (ml) data.match_label = ml;
    // Same timestamp for the reading and the state change so the post-match
    // lookup (readings since the battery went in) always finds this one.
    const now = formTime(form);
    await insertEvent(b.id, "beak_test", data as unknown as Record<string, unknown>, now);
    if (form.get("move") !== "0") await thenMove(b, "in_robot", now);
    refresh();
    return beakResult(b, data);
  });
}

/**
 * Post-match check: Beak reading + driver rating in one sheet. Writes the
 * post-match `beak_test`, then a `usage` event whose "before" numbers come from
 * the most recent pre-match Beak (since the battery went into the robot), and
 * moves the battery to Charging.
 */
export async function logPostMatch(batteryId: string, form: FormData): Promise<Result<BeakResult>> {
  return wrap(async () => {
    await guard();
    const b = await loadBattery(batteryId);
    const rating = num(form.get("driver_rating"));
    if (!rating || rating < 1 || rating > 5) throw new Error("Driver rating (1–5) is required");
    const beak = beakFromForm(form);
    beak.phase = "post_match";
    const ml = str(form.get("match_label"));
    if (ml) beak.match_label = ml;

    const now = formTime(form);
    // Latest pre-match reading since this battery went into the robot.
    const { data: pre } = await supabaseAdmin()
      .from("battery_events")
      .select("data, occurred_at")
      .eq("battery_id", b.id)
      .eq("type", "beak_test")
      .eq("data->>phase", "pre_match")
      // A minute of slack: the pre-match reading may have been logged just before the move.
      .gte("occurred_at", b.state === "in_robot" ? new Date(Date.parse(b.state_changed_at) - 60_000).toISOString() : new Date(0).toISOString())
      .lte("occurred_at", now)
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const preData = pre ? (pre.data as unknown as BeakTestData) : null;

    const usage: UsageData = {
      context: (str(form.get("context")) as UsageData["context"]) ?? "match",
      driver_rating: rating,
      voltage_after: beak.voltage,
      ir_after_mohm: beak.internal_resistance_mohm,
    };
    if (ml) usage.match_label = ml;
    if (beak.charge_pct !== undefined) usage.charge_pct_after = beak.charge_pct;
    if (preData) {
      usage.voltage_before = preData.voltage;
      usage.ir_before_mohm = preData.internal_resistance_mohm;
      if (preData.charge_pct !== undefined) usage.charge_pct_before = preData.charge_pct;
      if (pre?.occurred_at) usage.duration_min = Math.max(1, Math.round((Date.parse(now) - Date.parse(pre.occurred_at)) / 60_000));
    }
    await insertEvents(b.id, [{ type: "beak_test", data: beak }, { type: "usage", data: usage }], now);
    if (b.state === "in_robot" || b.state === "ready") await thenMove(b, "charging", now);
    refresh();
    return beakResult(b, beak);
  });
}

/** 100 A load tester: loaded voltage + whether it held for 10 s. */
export async function logLoadTest(batteryId: string, form: FormData): Promise<Result<{ pass: boolean }>> {
  return wrap(async () => {
    await guard();
    const lv = num(form.get("loaded_voltage"));
    if (lv === undefined) throw new Error("Loaded voltage is required");
    const held = form.get("held_10s") === "1";
    const data: LoadTestData = { loaded_voltage: lv, held_10s: held };
    const ov = num(form.get("open_voltage"));
    if (ov !== undefined) data.open_voltage = ov;
    const n = str(form.get("notes"));
    if (n) data.notes = n;
    await insertEvent(batteryId, "load_test", data as unknown as Record<string, unknown>, formTime(form));
    const settings = await loadSettings();
    refresh();
    return { pass: held && lv >= settings.load_test_min_v };
  });
}

export async function logBeak(batteryId: string, form: FormData): Promise<Result<BeakResult>> {
  return wrap(async () => {
    await guard();
    const b = await loadBattery(batteryId);
    const data = beakFromForm(form);
    await insertEvent(b.id, "beak_test", data as unknown as Record<string, unknown>, formTime(form));
    refresh();
    return beakResult(b, data);
  });
}

export async function logCba(batteryId: string, form: FormData): Promise<Result> {
  return wrap(async () => {
    await guard();
    const cap = num(form.get("measured_capacity"));
    if (cap === undefined) throw new Error("Measured capacity is required");
    const unit = str(form.get("capacity_unit")) ?? "mah";
    const data: CbaTestData = { measured_ah: unit === "ah" ? cap : Math.round(cap) / 1000 };
    const wh = num(form.get("measured_wh"));
    if (wh !== undefined) data.measured_wh = wh;
    const mode = str(form.get("mode"));
    if (mode !== undefined) {
      if (!CBA_MODES.includes(mode as CbaMode)) throw new Error("Bad discharge mode");
      data.mode = mode as CbaMode;
    }
    for (const key of ["test_current_a", "test_power_w", "test_resistance_ohm", "test_voltage_v", "cutoff_v", "ir_mohm", "temp_internal_c", "temp_external_c"] as const) {
      const v = num(form.get(key));
      if (v !== undefined) data[key] = v;
    }
    const dur = parseDuration(str(form.get("duration")));
    if (dur !== undefined) data.duration_min = dur;
    const n = str(form.get("notes"));
    if (n) data.notes = n;
    await insertEvent(batteryId, "cba_test", data as unknown as Record<string, unknown>, formTime(form));
    refresh();
  });
}

export async function logIncident(batteryId: string, form: FormData): Promise<Result> {
  return wrap(async () => {
    await guard();
    const b = await loadBattery(batteryId);
    const data: IncidentData = {
      kind: (str(form.get("kind")) as IncidentData["kind"]) ?? "other",
      notes: str(form.get("notes")) ?? "",
    };
    const ml = str(form.get("match_label"));
    if (ml) data.match_label = ml;
    const at = formTime(form);
    await insertEvent(b.id, "incident", data as unknown as Record<string, unknown>, at);
    if (form.get("flag") !== "0") await thenMove(b, "needs_attention", at);
    refresh();
  });
}

export async function addNote(batteryId: string, form: FormData): Promise<Result> {
  return wrap(async () => {
    await guard();
    const text = str(form.get("text"));
    if (!text) throw new Error("Note is empty");
    await insertEvent(batteryId, "note", { text }, formTime(form));
    refresh();
  });
}

/** A charge time from the form: an exact time from the browser, or a bare clock time, which is Pacific. */
function chargeTime(v: string): string {
  const iso = fromPacific(v) ?? (Number.isNaN(Date.parse(v)) ? null : new Date(v).toISOString());
  if (!iso) throw new Error("Couldn't read the charge times");
  return iso;
}

/** Manual charge log (e.g. charged on a charger not tracked via state). */
export async function logCharge(batteryId: string, form: FormData): Promise<Result> {
  return wrap(async () => {
    await guard();
    const started = str(form.get("started_at"));
    const ended = str(form.get("ended_at"));
    if (!started) throw new Error("Start time is required");
    const startedAt = chargeTime(started);
    const data: Record<string, unknown> = { started_at: startedAt };
    if (ended) {
      const endedAt = chargeTime(ended);
      if (endedAt < startedAt) throw new Error("The charge ends before it starts. Check the times.");
      data.ended_at = endedAt;
    }
    const c = str(form.get("charger"));
    if (c) data.charger = c;
    const rv = num(form.get("resting_voltage_after"));
    if (rv !== undefined) data.resting_voltage_after = rv;
    await insertEvent(batteryId, "charge", data, startedAt);
    if (ended && form.get("count_cycle") === "1")
      await addCycle(batteryId).catch((e: unknown) => {
        // Not worth a retry, which would log the charge twice.
        throw new Error(`The charge is logged, but its cycle wasn't counted (${messageOf(e)}). Add it under Edit.`);
      });
    refresh();
  });
}

// ---------------------------------------------------------------------------
// Batteries CRUD
// ---------------------------------------------------------------------------

export async function createBattery(form: FormData): Promise<Result<{ name: string }>> {
  return wrap(async () => {
    await guard();
    const name = str(form.get("name"));
    if (!name) throw new Error("Name is required");
    const row = {
      name,
      brand_model: str(form.get("brand_model")) ?? "",
      capacity_ah: num(form.get("capacity_ah")) ?? 18,
      purchase_date: str(form.get("purchase_date")) ?? null,
      manufacture_date: str(form.get("manufacture_date")) ?? null,
      notes: str(form.get("notes")) ?? "",
      status: (str(form.get("status")) as BatteryStatus) ?? "active",
      state: (str(form.get("state")) as BatteryState) ?? "ready",
      cycle_count: num(form.get("cycle_count")) ?? 0,
    };
    const { data, error } = await supabaseAdmin().from("batteries").insert(row).select("id, name").single();
    if (error) {
      if (error.code === "23505") throw new Error(`A battery named "${name}" already exists`);
      throw error;
    }
    await insertEvent(data.id, "note", { text: "Battery added" });
    refresh();
    return { name: data.name as string };
  });
}

export async function updateBattery(batteryId: string, form: FormData): Promise<Result<{ name: string }>> {
  return wrap(async () => {
    await guard();
    const name = str(form.get("name"));
    if (!name) throw new Error("Name is required");
    const patch = {
      name,
      brand_model: str(form.get("brand_model")) ?? "",
      capacity_ah: num(form.get("capacity_ah")) ?? 18,
      purchase_date: str(form.get("purchase_date")) ?? null,
      manufacture_date: str(form.get("manufacture_date")) ?? null,
      notes: str(form.get("notes")) ?? "",
      cycle_count: num(form.get("cycle_count")) ?? 0,
    };
    const { error } = await supabaseAdmin().from("batteries").update(patch).eq("id", batteryId);
    if (error) {
      if (error.code === "23505") throw new Error(`A battery named "${name}" already exists`);
      throw error;
    }
    refresh();
    return { name };
  });
}

export async function setStatus(batteryId: string, to: BatteryStatus, reason?: string, queuedMsAgo?: number): Promise<Result> {
  return wrap(async () => {
    await guard();
    const b = await loadBattery(batteryId);
    if (b.status === to) return;
    const data: Record<string, unknown> = { from: b.status, to };
    if (reason) data.reason = reason;
    await insertEvent(b.id, "status_change", data, madeAt(queuedMsAgo));
    const { error } = await supabaseAdmin()
      .from("batteries")
      .update({ status: to, retired_reason: to === "retired" ? reason ?? null : null })
      .eq("id", b.id);
    if (error) throw error;
    refresh();
  });
}

export async function deleteBattery(batteryId: string): Promise<Result> {
  return wrap(async () => {
    await guard();
    const { error } = await supabaseAdmin().from("batteries").delete().eq("id", batteryId);
    if (error) throw error;
    refresh();
  });
}

// ---------------------------------------------------------------------------
// Settings / auth
// ---------------------------------------------------------------------------

export async function updateSettings(form: FormData): Promise<Result> {
  return wrap(async () => {
    await guard();
    const keys: (keyof Settings)[] = [
      "min_rest_after_charge_min",
      "max_charge_duration_min",
      "ir_warn_mohm",
      "ir_practice_mohm",
      "ir_suspect_mohm",
      "ir_fail_mohm",
      "load_test_min_v",
      "capacity_warn_pct",
      "capacity_fail_pct",
      "cba_a_wh",
      "cba_b_wh",
      "peukert_k",
      "cba_max_temp_c",
      "max_cycles_warn",
    ];
    const patch: Record<string, number> = {};
    for (const k of keys) {
      const v = num(form.get(k));
      if (v === undefined || v < 0) throw new Error(`Invalid value for ${k}`);
      patch[k] = v;
    }
    if (!(patch.ir_warn_mohm <= patch.ir_practice_mohm && patch.ir_practice_mohm <= patch.ir_suspect_mohm && patch.ir_suspect_mohm <= patch.ir_fail_mohm))
      throw new Error("IR tiers must be in order: comp-ready ≤ practice ≤ suspect ≤ retire");
    if (patch.cba_b_wh > patch.cba_a_wh) throw new Error("CBA B-tier cutoff must be ≤ A-tier cutoff");
    if (patch.peukert_k < 1 || patch.peukert_k > 1.6) throw new Error("Peukert exponent should be between 1.0 and 1.6");
    const { error } = await supabaseAdmin().from("settings").update(patch).eq("id", 1);
    if (error) throw error;
    refresh();
  });
}

export async function logout() {
  const client = await workAuthClient();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) throw error;
  redirect("/login");
}
