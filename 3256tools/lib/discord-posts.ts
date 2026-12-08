import "server-only";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "./supabase";
import type { DiscordAttachment, SavedFile } from "./discord";

// "Post to 3256tools" posts a whole Discord message, files included. The form only carries
// a custom_id, so the message waits in storage until it's submitted, and its attachments are
// copied off Discord's CDN (whose links expire) into the private work-imports bucket, served
// to signed-in users by app/api/work/files/[id].

const BUCKET = "work-imports";
const MAX_FILES = 10;
const MAX_BYTES = 25 * 1024 * 1024;

/** Discord's REST API; e2e points it at a local stand-in. */
function discordApi() {
  return (process.env.DISCORD_API_URL || "https://discord.com/api/v10").replace(/\/$/, "");
}

/** Only files on Discord's CDN are fetched (plus the e2e stand-in), so nothing else can be. */
function allowedFileUrl(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && (u.hostname === "cdn.discordapp.com" || u.hostname === "media.discordapp.net"))
      return true;
    return !!process.env.DISCORD_API_URL && u.origin === new URL(process.env.DISCORD_API_URL).origin;
  } catch {
    return false;
  }
}

export type PendingPost = { text: string; attachments: DiscordAttachment[] };

const pendingPath = (messageId: string, userId: string) => `discord/pending/${messageId}-${userId}.json`;

export async function savePendingPost(messageId: string, userId: string, post: PendingPost) {
  const attachments = post.attachments.slice(0, MAX_FILES).map(({ id, filename, url, size, content_type }) => ({
    id,
    filename,
    url,
    size,
    content_type,
  }));
  const { error } = await supabaseAdmin()
    .storage.from(BUCKET)
    .upload(pendingPath(messageId, userId), new Blob([JSON.stringify({ text: post.text, attachments })]), {
      upsert: true,
      contentType: "application/json",
    });
  if (error) throw error;
}

/** The message saved when the form opened, removed once read. Null when it's gone. */
export async function takePendingPost(messageId: string, userId: string): Promise<PendingPost | null> {
  const storage = supabaseAdmin().storage.from(BUCKET);
  const path = pendingPath(messageId, userId);
  const { data, error } = await storage.download(path);
  if (error || !data) return null;
  await storage.remove([path]);
  try {
    const post = JSON.parse(await data.text());
    return { text: String(post.text ?? ""), attachments: Array.isArray(post.attachments) ? post.attachments : [] };
  } catch {
    return null;
  }
}

/** Copies attachments into storage. Files that can't be fetched are skipped, and counted. */
export async function saveAttachments(attachments: DiscordAttachment[]) {
  const saved: SavedFile[] = [];
  let skipped = 0;
  for (const a of attachments.slice(0, MAX_FILES)) {
    try {
      if (!allowedFileUrl(a.url) || a.size > MAX_BYTES) throw new Error("not allowed");
      const res = await fetch(a.url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_BYTES) throw new Error("too big");
      const hash = createHash("sha256").update(bytes).digest("hex");
      const type = a.content_type || res.headers.get("content-type") || "application/octet-stream";
      const { error } = await supabaseAdmin()
        .storage.from(BUCKET)
        .upload(`discord/${hash}`, new Blob([bytes]), { upsert: true, contentType: type });
      if (error) throw error;
      saved.push({ name: a.filename || "file", href: `/api/work/files/discord-${hash}`, image: type.startsWith("image/") });
    } catch (e) {
      console.error("Couldn't save a Discord attachment", a.filename, e);
      skipped++;
    }
  }
  return { saved, skipped: skipped + Math.max(0, attachments.length - MAX_FILES) };
}

/** Replaces the "thinking…" reply to a deferred interaction. Best-effort. */
export async function editReply(applicationId: string, token: string, content: string) {
  try {
    await fetch(`${discordApi()}/webhooks/${applicationId}/${token}/messages/@original`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    console.error("Couldn't edit the Discord reply", e);
  }
}
