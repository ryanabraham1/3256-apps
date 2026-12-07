import "server-only";
import { createHmac } from "node:crypto";
import { supabaseAdmin } from "./supabase";
import { done, type WorkData } from "./work";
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

export type DiscordMember = { memberId: string; name: string; canWrite: boolean };

/** The active workspace account linked to a Discord user, if any. */
export async function memberForDiscord(discordId: string): Promise<DiscordMember | null> {
  const { data: access } = await supabaseAdmin()
    .from("work_access")
    .select("email,role,member_id")
    .eq("discord_id", discordId)
    .eq("disabled", false)
    .maybeSingle();
  if (!access?.member_id) return null;
  const { data: member } = await supabaseAdmin()
    .from("work_items")
    .select("title")
    .eq("id", access.member_id)
    .maybeSingle();
  return { memberId: access.member_id, name: member?.title || access.email, canWrite: access.role !== "viewer" };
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
