import "server-only";
import { createHmac } from "node:crypto";
import { supabaseAdmin } from "./supabase";
import { done, validateWorkInput, type WorkData, type WorkItem } from "./work";
import { SEVERITIES, type Severity } from "./pit";
import { STATE_LABEL, type BatteryState } from "./types";
import type { ProjectChoice } from "./discord";

/** The Discord app's public key (Developer Portal → General Information). Unset turns the bot off. */
export function discordPublicKey() {
  return process.env.DISCORD_PUBLIC_KEY?.trim() || null;
}

/**
 * Signs /link tokens. Derived from the service role key so the bot needs no extra secret;
 * the label keeps it from being usable for anything else.
 */
export function discordLinkSecret() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
  return createHmac("sha256", key).update("3256tools discord link v1").digest("hex");
}

export type DiscordMember = { memberId: string; name: string; canWrite: boolean; userId: string | null };

/** The active workspace account linked to a Discord user, if any. */
export async function memberForDiscord(discordId: string): Promise<DiscordMember | null> {
  const { data: access } = await supabaseAdmin()
    .from("work_access")
    .select("email,role,member_id,user_id")
    .eq("discord_id", discordId)
    .eq("disabled", false)
    .maybeSingle();
  if (!access?.member_id) return null;
  const { data: member } = await supabaseAdmin()
    .from("work_items")
    .select("title")
    .eq("id", access.member_id)
    .maybeSingle();
  return {
    memberId: access.member_id,
    name: member?.title || access.email,
    canWrite: access.role !== "viewer",
    userId: access.user_id,
  };
}

/** Active projects matching a search, open ones first, most recently changed first. */
export async function findProjects(query = ""): Promise<ProjectChoice[]> {
  const { data, error } = await supabaseAdmin()
    .from("work_items")
    .select("id,title,data,archived,deleted_at,kind,updated_at")
    .eq("kind", "project")
    .eq("archived", false)
    .is("deleted_at", null)
    .order("updated_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  const q = query.trim().toLowerCase();
  type Row = { id: string; title: string; data: WorkData };
  const rows = ((data ?? []) as Row[]).filter((p) => !q || p.title.toLowerCase().includes(q));
  const isDone = (p: Row) => done({ data: p.data } as Parameters<typeof done>[0]);
  return [...rows.filter((p) => !isDone(p)), ...rows.filter(isDone)].map((p) => ({
    id: p.id,
    title: p.title,
    status: p.data?.status,
  }));
}

/** A project by id, or by exact title when someone typed a name instead of picking from the list. */
export async function findProject(idOrTitle: string) {
  const value = idOrTitle.trim();
  const base = () =>
    supabaseAdmin().from("work_items").select("id,title").eq("kind", "project").eq("archived", false).is("deleted_at", null);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    const { data } = await base().eq("id", value).maybeSingle();
    return data as { id: string; title: string } | null;
  }
  const matches = (await findProjects(value)).filter((p) => p.title.toLowerCase() === value.toLowerCase());
  return matches.length === 1 ? { id: matches[0].id, title: matches[0].title } : null;
}

export async function addProjectUpdate(projectId: string, member: DiscordMember, body: string) {
  const { error } = await supabaseAdmin().from("work_events").insert({
    item_id: projectId,
    actor: member.name,
    actor_id: member.memberId,
    body,
    type: "update",
  });
  if (error) throw error;
}

/** Links a Discord user to a signed-in account, moving the link off any other account. */
export async function linkDiscord(userId: string, discordId: string) {
  const db = supabaseAdmin();
  const { error: clear } = await db.from("work_access").update({ discord_id: null }).eq("discord_id", discordId);
  if (clear) throw clear;
  const { data, error } = await db.from("work_access").update({ discord_id: discordId }).eq("user_id", userId).eq("disabled", false).select("email");
  if (error) throw error;
  if (!data?.length) throw new Error("Your account no longer has workspace access.");
}

export async function unlinkDiscord(userId: string) {
  const { error } = await supabaseAdmin().from("work_access").update({ discord_id: null }).eq("user_id", userId);
  if (error) throw error;
}

export async function linkedDiscordId(userId: string) {
  const { data } = await supabaseAdmin().from("work_access").select("discord_id").eq("user_id", userId).maybeSingle();
  return (data?.discord_id as string | null) ?? null;
}

// ── Tasks ──

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type TaskRow = Pick<WorkItem, "id" | "number" | "title" | "data" | "revision">;

/** "WB-12": the task's team code and number, as the site shows it. */
export async function taskCodes(tasks: TaskRow[]) {
  const teamIds = [...new Set(tasks.map((t) => t.data.team).filter(Boolean))] as string[];
  const { data } = teamIds.length
    ? await supabaseAdmin().from("work_items").select("id,data").in("id", teamIds)
    : { data: [] as { id: string; data: WorkData }[] };
  const codes = new Map((data ?? []).map((t) => [t.id, (t.data as WorkData).identifier || "WB"]));
  return (t: TaskRow) => t.data.source?.identifier || `${codes.get(t.data.team ?? "") ?? "WB"}-${t.number}`;
}

/** Creates a task as a linked member, through the same database function the site uses. */
export async function createTask(
  member: DiscordMember,
  input: { title: string; projectId?: string; assigneeId?: string; priority?: number; description?: string },
) {
  if (!member.userId) throw new Error("Your account isn't fully set up. Sign in to 3256tools once, then try again.");
  const db = supabaseAdmin();
  let team: string | undefined;
  if (input.projectId) {
    const { data: project } = await db.from("work_items").select("data").eq("id", input.projectId).maybeSingle();
    team = (project?.data as WorkData | undefined)?.team;
  }
  if (!team) {
    // Like a task made on the site: the first team.
    const { data: first } = await db
      .from("work_items")
      .select("id")
      .eq("kind", "team")
      .is("deleted_at", null)
      .order("created_at")
      .limit(1)
      .maybeSingle();
    team = first?.id;
  }
  const valid = validateWorkInput("issue", input.title, {
    status: "Todo",
    priority: input.priority ?? 0,
    ...(team ? { team } : {}),
    ...(input.projectId ? { project: input.projectId } : {}),
    ...(input.assigneeId ? { assignee: input.assigneeId } : {}),
    ...(input.description ? { description: input.description } : {}),
  });
  const { data, error } = await db.rpc("mutate_work_authenticated", { changes: [valid], auth_id: member.userId });
  if (error) throw error;
  const task = (data as WorkItem[])[0];
  return { id: task.id, title: task.title, code: (await taskCodes([task]))(task), item: task };
}

/** Open tasks: assigned to the member first (all of theirs when `mineOnly`), most urgent first. */
export async function openTasks(memberId: string, { query = "", mineOnly = false } = {}) {
  let req = supabaseAdmin()
    .from("work_items")
    .select("id,number,title,data,revision")
    .eq("kind", "issue")
    .eq("archived", false)
    .is("deleted_at", null)
    .order("updated_at", { ascending: false })
    .limit(1000);
  if (mineOnly) req = req.eq("data->>assignee", memberId);
  const { data, error } = await req;
  if (error) throw error;
  const q = query.trim().toLowerCase();
  const rows = ((data ?? []) as TaskRow[]).filter((t) => !done(t as WorkItem));
  const code = await taskCodes(rows);
  const rank = (t: TaskRow) => (t.data.priority ? t.data.priority : 5);
  return rows
    .map((t) => ({ ...t, code: code(t) }))
    .filter((t) => !q || t.title.toLowerCase().includes(q) || t.code.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(b.data.assignee === memberId) - Number(a.data.assignee === memberId) ||
        rank(a) - rank(b) ||
        (a.data.due ?? "9999").localeCompare(b.data.due ?? "9999"),
    );
}

/** Sets (or with an empty reason clears) why a task is stuck. */
export async function setTaskBlocked(member: DiscordMember, taskId: string, reason: string) {
  if (!member.userId) throw new Error("Your account isn't fully set up. Sign in to 3256tools once, then try again.");
  if (!UUID.test(taskId)) return null;
  const { data: task } = await supabaseAdmin()
    .from("work_items")
    .select("id,number,title,data,revision,kind,deleted_at")
    .eq("id", taskId)
    .maybeSingle();
  if (!task || task.kind !== "issue" || task.deleted_at) return null;
  const before = task.data as WorkData;
  const valid = validateWorkInput("issue", task.title, { blocked: reason }, before);
  // Restated because the database moves a repeating task to its next date when they're left out
  // (the site does the same in app/work-actions.ts).
  const keep: WorkData = {};
  if (before.due !== undefined) keep.due = before.due;
  if (before.recurrence !== undefined) keep.recurrence = before.recurrence;
  const { error } = await supabaseAdmin().rpc("mutate_work_authenticated", {
    changes: [{ id: task.id, revision: task.revision, data: { ...keep, ...valid.data } }],
    auth_id: member.userId,
  });
  if (error) throw error;
  return { id: task.id as string, title: task.title as string, code: (await taskCodes([task as TaskRow]))(task as TaskRow) };
}

// ── Robot issues ──

export async function logRobotIssue(
  member: DiscordMember,
  input: { title: string; severity: string; area?: string; match?: string; details?: string },
) {
  if (!(SEVERITIES as readonly string[]).includes(input.severity)) throw new Error("Pick a severity");
  const db = supabaseAdmin();
  const { data: event } = await db.from("pit_events").select("id").eq("active", true).maybeSingle();
  const row = {
    title: input.title.trim().slice(0, 200),
    details: (input.details ?? "").trim().slice(0, 2000),
    area: (input.area ?? "").trim().slice(0, 60),
    match_label: (input.match ?? "").trim().slice(0, 40),
    severity: input.severity as Severity,
    status: "open",
    event_id: event?.id ?? null,
    reported_by: member.name,
  };
  const { data, error } = await db.from("pit_problems").insert(row).select("id").single();
  if (error) throw error;
  return { id: data.id as string, ...row };
}

// ── Batteries ──

export type BatteryRow = { id: string; name: string; state: BatteryState; state_changed_at: string; status: string };

export async function listBatteries(query = "") {
  const { data, error } = await supabaseAdmin()
    .from("batteries")
    .select("id,name,state,state_changed_at,status")
    .neq("status", "retired")
    .order("name");
  if (error) throw error;
  const q = query.trim().toLowerCase();
  return ((data ?? []) as BatteryRow[]).filter((b) => !q || b.name.toLowerCase().includes(q));
}

/** A battery by id, or by exact name when someone typed it instead of picking from the list. */
export async function findBattery(idOrName: string) {
  const value = idOrName.trim().toLowerCase();
  const all = await listBatteries();
  return all.find((b) => b.id === idOrName.trim()) ?? all.find((b) => b.name.toLowerCase() === value) ?? null;
}

export { STATE_LABEL as BATTERY_STATE_LABEL };
