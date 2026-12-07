import "server-only";
import { headers } from "next/headers";
import { supabaseAdmin } from "./supabase";
import { taskCodes } from "./discord-server";
import type { WorkItem, WorkKind } from "./work";

// Posts that 3256tools makes to Discord channels on its own (setup: docs/discord-bot.md).
// Each kind has its own webhook so it can go to its own channel, falling back to the
// project-updates webhook. All best-effort: a failed post never fails the save behind it.

type Channel = "tasks" | "pit";
function webhookFor(channel: Channel) {
  const own = channel === "tasks" ? process.env.DISCORD_TASKS_WEBHOOK_URL : process.env.DISCORD_PIT_WEBHOOK_URL;
  return own?.trim() || process.env.DISCORD_WEBHOOK_URL?.trim() || null;
}

async function send(channel: Channel, payload: Record<string, unknown>) {
  const url = webhookFor(channel);
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "3256Tools", allowed_mentions: { parse: [] }, ...payload }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
}

/** Links in posts go to production, whichever host handled the save. */
async function siteOrigin() {
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (production) return `https://${production}`;
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (host) return `${h.get("x-forwarded-proto") ?? "https"}://${host}`;
  } catch {}
  return "";
}

const ROUTES: Partial<Record<WorkKind, string>> = {
  issue: "issues",
  project: "projects",
  milestone: "projects",
  initiative: "initiatives",
  document: "documents",
};
function itemLink(origin: string, item: Pick<WorkItem, "id" | "kind">) {
  return `${origin}/work/${ROUTES[item.kind] ?? "issues"}/${item.id}`;
}

/** Discord user ids of active, linked accounts, by member id. */
async function discordIds(memberIds: string[]) {
  const ids = [...new Set(memberIds)].filter(Boolean);
  if (!ids.length) return new Map<string, string>();
  const { data } = await supabaseAdmin()
    .from("work_access")
    .select("member_id,discord_id")
    .in("member_id", ids)
    .eq("disabled", false)
    .not("discord_id", "is", null);
  return new Map((data ?? []).map((a) => [a.member_id as string, a.discord_id as string]));
}

const escape = (text: string) => text.replace(/([*_~`|\\[\]<>])/g, "\\$1");

/**
 * Pings people in the tasks channel when they're given a task, unless they gave it to
 * themselves. `items` are saved tasks whose assignee is new.
 */
export async function notifyAssignments(items: WorkItem[], actor: { memberId: string; name: string }) {
  try {
    const given = items.filter((i) => i.kind === "issue" && i.data.assignee && i.data.assignee !== actor.memberId);
    if (!given.length) return;
    const linked = await discordIds(given.map((i) => i.data.assignee!));
    const pinged = given.filter((i) => linked.has(i.data.assignee!));
    if (!pinged.length) return;
    const [code, origin] = await Promise.all([taskCodes(pinged), siteOrigin()]);
    const lines = pinged.slice(0, 20).map(
      (i) => `<@${linked.get(i.data.assignee!)}> you were assigned **[${code(i)}](<${itemLink(origin, i)}>)** ${escape(i.title)}`,
    );
    const users = [...new Set(pinged.map((i) => linked.get(i.data.assignee!)!))];
    await send("tasks", {
      content: `${lines.join("\n")}\n-# by ${escape(actor.name)}`.slice(0, 2000),
      allowed_mentions: { users: users.slice(0, 100) },
    });
  } catch (e) {
    console.error("Discord assignment ping failed", e);
  }
}

/** Pings people @-mentioned (by their name, as the site's inbox matches them) in a comment. */
export async function notifyMentions(itemId: string, body: string, actor: { memberId: string; name: string }) {
  try {
    if (!body.includes("@")) return;
    const db = supabaseAdmin();
    const { data: members } = await db.from("work_items").select("id,title").eq("kind", "member").is("deleted_at", null);
    const text = body.toLowerCase();
    const mentioned = (members ?? [])
      .filter((m) => m.id !== actor.memberId && m.title && text.includes(`@${String(m.title).toLowerCase()}`))
      .map((m) => m.id as string);
    if (!mentioned.length) return;
    const linked = await discordIds(mentioned);
    if (!linked.size) return;
    const { data: item } = await db.from("work_items").select("id,kind,number,title,data,revision").eq("id", itemId).single();
    if (!item) return;
    const [code, origin] = await Promise.all([taskCodes([item as WorkItem]), siteOrigin()]);
    const name = item.kind === "issue" ? `**[${code(item as WorkItem)}](<${itemLink(origin, item as WorkItem)}>)** ${escape(item.title)}` : `**[${escape(item.title)}](<${itemLink(origin, item as WorkItem)}>)**`;
    const users = [...linked.values()];
    const quote = body.trim().slice(0, 300).split("\n").map((l) => `> ${l}`).join("\n");
    await send("tasks", {
      content: `${users.map((u) => `<@${u}>`).join(" ")} ${escape(actor.name)} mentioned you on ${name}\n${quote}`.slice(0, 2000),
      allowed_mentions: { users: users.slice(0, 100) },
    });
  } catch (e) {
    console.error("Discord mention ping failed", e);
  }
}

const SEVERITY_COLOR: Record<string, number> = { minor: 0x9ca3af, major: 0xf59e0b, critical: 0xdc2626 };
const SEVERITY_NAME: Record<string, string> = { minor: "Minor", major: "Major", critical: "Critical" };

/** Posts a newly logged robot issue to the pit channel. */
export async function notifyRobotIssue(issue: {
  title: string;
  severity: string;
  area?: string;
  match_label?: string;
  details?: string;
  reported_by?: string;
}) {
  try {
    const origin = await siteOrigin();
    const fields = [
      { name: "Severity", value: SEVERITY_NAME[issue.severity] ?? issue.severity, inline: true },
      ...(issue.area ? [{ name: "Area", value: issue.area.slice(0, 1024), inline: true }] : []),
      ...(issue.match_label ? [{ name: "Match", value: issue.match_label.slice(0, 1024), inline: true }] : []),
    ];
    await send("pit", {
      embeds: [
        {
          title: `Robot issue: ${issue.title}`.slice(0, 256),
          ...(origin ? { url: `${origin}/pit/problems` } : {}),
          ...(issue.details ? { description: issue.details.slice(0, 4000) } : {}),
          color: SEVERITY_COLOR[issue.severity] ?? SEVERITY_COLOR.minor,
          fields,
          ...(issue.reported_by ? { footer: { text: issue.reported_by.slice(0, 2048) } } : {}),
        },
      ],
    });
  } catch (e) {
    console.error("Discord robot issue post failed", e);
  }
}
