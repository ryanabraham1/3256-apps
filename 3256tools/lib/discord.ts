// Discord bot helpers that need no database or env: request signatures, link tokens,
// command definitions and response shapes. The route is app/api/discord/route.ts; the
// database side is lib/discord-server.ts. Kept free of "server-only" so tests can import it.
import { createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";

export const InteractionType = { PING: 1, COMMAND: 2, AUTOCOMPLETE: 4, MODAL_SUBMIT: 5 } as const;
export const CommandType = { SLASH: 1, MESSAGE: 3 } as const;
/** Discord's ephemeral flag: only the person who used the command sees the reply. */
const EPHEMERAL = 64;
/** Discord rejects requests whose signed timestamp is older than this; so do we (replays). */
const MAX_AGE_S = 5 * 60;
const LINK_TTL_S = 15 * 60;

export const COMMAND_NAMES = {
  update: "update",
  link: "link",
  post: "Post to 3256tools",
  task: "task",
  makeTask: "Make a task",
  blocked: "blocked",
  myTasks: "mytasks",
  robotIssue: "robot-issue",
  battery: "battery",
} as const;
export const POST_MODAL = "post";
export const TASK_MODAL = "task";

const PRIORITY_CHOICES = [
  { name: "Urgent", value: 1 },
  { name: "High", value: 2 },
  { name: "Medium", value: 3 },
  { name: "Low", value: 4 },
];
const SEVERITY_CHOICES = [
  { name: "Minor", value: "minor" },
  { name: "Major", value: "major" },
  { name: "Critical", value: "critical" },
];
const BATTERY_STATE_CHOICES = [
  { name: "Ready", value: "ready" },
  { name: "In robot", value: "in_robot" },
  { name: "Charging", value: "charging" },
  { name: "Needs attention", value: "needs_attention" },
];

/** What scripts/discord-commands.mjs registers with Discord: installed to servers, used only inside them. */
export const DISCORD_COMMANDS = [
  {
    type: CommandType.SLASH,
    name: COMMAND_NAMES.update,
    description: "Post a project update to 3256tools",
    integration_types: [0],
    contexts: [0],
    options: [
      { type: 3, name: "project", description: "Which project", required: true, autocomplete: true },
      { type: 3, name: "text", description: "The update", required: true, max_length: 4000 },
    ],
  },
  {
    type: CommandType.SLASH,
    name: COMMAND_NAMES.link,
    description: "Link your Discord account to your 3256tools account",
    integration_types: [0],
    contexts: [0],
  },
  { type: CommandType.MESSAGE, name: COMMAND_NAMES.post, integration_types: [0], contexts: [0] },
  {
    type: CommandType.SLASH,
    name: COMMAND_NAMES.task,
    description: "Create a task on 3256tools",
    integration_types: [0],
    contexts: [0],
    options: [
      { type: 3, name: "title", description: "What needs doing", required: true, max_length: 300 },
      { type: 3, name: "project", description: "Which project", autocomplete: true },
      { type: 6, name: "assignee", description: "Who does it (needs a linked account)" },
      { type: 4, name: "priority", description: "How urgent", choices: PRIORITY_CHOICES },
      { type: 3, name: "details", description: "More detail", max_length: 4000 },
    ],
  },
  { type: CommandType.MESSAGE, name: COMMAND_NAMES.makeTask, integration_types: [0], contexts: [0] },
  {
    type: CommandType.SLASH,
    name: COMMAND_NAMES.blocked,
    description: "Mark one of your tasks blocked (leave the reason out to unblock it)",
    integration_types: [0],
    contexts: [0],
    options: [
      { type: 3, name: "task", description: "Which task", required: true, autocomplete: true },
      { type: 3, name: "reason", description: "What it's waiting on, e.g. \"3/8 bolts\"", max_length: 2000 },
    ],
  },
  {
    type: CommandType.SLASH,
    name: COMMAND_NAMES.myTasks,
    description: "Your open tasks on 3256tools (only you see the list)",
    integration_types: [0],
    contexts: [0],
  },
  {
    type: CommandType.SLASH,
    name: COMMAND_NAMES.robotIssue,
    description: "Log a robot issue on the pit issues list",
    integration_types: [0],
    contexts: [0],
    options: [
      { type: 3, name: "title", description: "What went wrong", required: true, max_length: 200 },
      { type: 3, name: "severity", description: "How bad", required: true, choices: SEVERITY_CHOICES },
      { type: 3, name: "area", description: "Subsystem, e.g. Intake", max_length: 60 },
      { type: 3, name: "match", description: "Match, e.g. Q12", max_length: 40 },
      { type: 3, name: "details", description: "More detail", max_length: 2000 },
    ],
  },
  {
    type: CommandType.SLASH,
    name: COMMAND_NAMES.battery,
    description: "See which batteries are ready, or change one's state",
    integration_types: [0],
    contexts: [0],
    options: [
      { type: 3, name: "battery", description: "Which battery (leave out to list them all)", autocomplete: true },
      { type: 3, name: "state", description: "Change it to", choices: BATTERY_STATE_CHOICES },
    ],
  },
];

/**
 * Checks Discord's Ed25519 signature over timestamp + raw body. Discord sends deliberately
 * bad signatures when the endpoint is saved, and refuses an endpoint that accepts them.
 */
export function verifyDiscordRequest(
  publicKeyHex: string,
  signatureHex: string | null,
  timestamp: string | null,
  body: string,
  nowS = Math.floor(Date.now() / 1000),
) {
  if (!signatureHex || !timestamp || !/^[0-9a-f]{128}$/i.test(signatureHex) || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowS - Number(timestamp)) > MAX_AGE_S) return false;
  if (!/^[0-9a-f]{64}$/i.test(publicKeyHex)) return false;
  try {
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(publicKeyHex, "hex").toString("base64url") },
      format: "jwk",
    });
    return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

export type LinkClaim = { id: string; name: string };

/** A short-lived signed link that proves which Discord user ran /link. */
export function signLinkToken(secret: string, claim: LinkClaim, nowS = Math.floor(Date.now() / 1000)) {
  const payload = Buffer.from(JSON.stringify({ d: claim.id, n: claim.name, e: nowS + LINK_TTL_S })).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

export function readLinkToken(secret: string, token: string, nowS = Math.floor(Date.now() / 1000)): LinkClaim | null {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { d, n, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof d !== "string" || !/^[0-9]{15,21}$/.test(d) || typeof n !== "string" || typeof e !== "number" || e < nowS)
      return null;
    return { id: d, name: n };
  } catch {
    return null;
  }
}

/** A modal's custom_id carries the message being cross-posted and who wrote it. */
export function postModalId(messageId: string, authorId: string) {
  return `${POST_MODAL}:${messageId}:${authorId}`;
}
export function readPostModalId(customId: string) {
  const [kind, messageId, authorId] = customId.split(":");
  if (kind !== POST_MODAL || !/^\d{15,21}$/.test(messageId ?? "") || !/^\d{15,21}$/.test(authorId ?? "")) return null;
  return { messageId, authorId };
}

export function messageUrl(guildId: string, channelId: string, messageId: string) {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

/** A Discord attachment, as it arrives in an interaction's resolved message. */
export type DiscordAttachment = { id: string; filename: string; url: string; size: number; content_type?: string };
/** An attachment saved on 3256tools: where the site serves it, and whether to show it inline. */
export type SavedFile = { name: string; href: string; image: boolean };

/** Markdown for saved attachments: images shown inline, other files as links. */
export function filesMarkdown(files: SavedFile[]) {
  return files
    .map((f) => {
      const name = f.name.replace(/[[\]\\]/g, "\\$&");
      return f.image ? `![${name}](${f.href})` : `[📎 ${name}](${f.href})`;
    })
    .join("\n\n");
}

/** The update body for a cross-posted message: its text and files, then a link back to it. */
export function crossPostBody(text: string, url: string, files: SavedFile[] = []) {
  return [text.trim(), filesMarkdown(files), `[View on Discord](${url})`].filter(Boolean).join("\n\n");
}

export type ProjectChoice = { id: string; title: string; status?: string };

/** Discord caps choices and select options at 25, with labels of at most 100 characters. */
export function projectChoices(projects: ProjectChoice[]) {
  return projects.slice(0, 25).map((p) => ({ name: p.title.slice(0, 100) || "Untitled", value: p.id }));
}

/**
 * "Post to 3256tools" form: only the project to post to. The message is posted as written
 * (formatting, images and files), so the form just previews it.
 */
export function postModal(customId: string, projects: ProjectChoice[], text: string, fileCount = 0) {
  const body = text.trim();
  const preview = body.length > 1500 ? `${body.slice(0, 1500)}…` : body;
  const files = fileCount ? `-# + ${fileCount} attachment${fileCount === 1 ? "" : "s"}` : "";
  return {
    type: 9,
    data: {
      custom_id: customId,
      title: "Post to 3256tools",
      components: [
        { type: 10, content: [preview, files].filter(Boolean).join("\n") || "-# (no text)" },
        {
          type: 18,
          label: "Project",
          description: "The whole message is posted, with a link back to it.",
          component: {
            type: 3,
            custom_id: "project",
            placeholder: "Choose a project",
            options: projects.slice(0, 25).map((p) => ({
              label: p.title.slice(0, 100) || "Untitled",
              value: p.id,
              ...(p.status ? { description: p.status.slice(0, 100) } : {}),
            })),
          },
        },
      ],
    },
  };
}

export function taskModalId(messageId: string) {
  return `${TASK_MODAL}:${messageId}`;
}
export function readTaskModalId(customId: string) {
  const [kind, messageId] = customId.split(":");
  return kind === TASK_MODAL && /^\d{15,21}$/.test(messageId ?? "") ? { messageId } : null;
}

/** A task title from a message: its first non-empty line, without markdown markers. */
export function titleFromMessage(text: string) {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.replace(/^(#{1,3}|>>>|>|-#|[-*]|\d+\.)\s+/, "").replace(/[*_~`|]/g, "").slice(0, 300).trim();
}

/** "Make a task" form: title, project, assignee and details, filled from the message. */
export function taskModal(customId: string, projects: ProjectChoice[], text: string) {
  const title = titleFromMessage(text);
  return {
    type: 9,
    data: {
      custom_id: customId,
      title: "Make a task",
      components: [
        {
          type: 18,
          label: "Title",
          component: { type: 4, custom_id: "title", style: 1, max_length: 300, required: true, ...(title ? { value: title } : {}) },
        },
        // A select needs at least one option, so with no projects there's no picker.
        ...(projects.length
          ? [
              {
                type: 18,
                label: "Project",
                component: {
                  type: 3,
                  custom_id: "project",
                  placeholder: "No project",
                  required: false,
                  options: projects.slice(0, 25).map((p) => ({ label: p.title.slice(0, 100) || "Untitled", value: p.id })),
                },
              },
            ]
          : []),
        {
          type: 18,
          label: "Assignee",
          description: "They need a linked account (/link).",
          component: { type: 5, custom_id: "assignee", required: false, max_values: 1 },
        },
        {
          type: 18,
          label: "Details",
          description: "A link back to the message is added.",
          component: {
            type: 4,
            custom_id: "details",
            style: 2,
            max_length: 4000,
            required: false,
            ...(text.trim() ? { value: text.slice(0, 4000) } : {}),
          },
        },
      ],
    },
  };
}

/** A reply the whole channel sees. Mentions never ping anyone. */
export function publicReply(content: string) {
  return { type: 4, data: { content: content.slice(0, 2000), allowed_mentions: { parse: [] } } };
}

/** A reply only the person who used the command sees. Mentions never ping anyone. */
export function reply(content: string) {
  return { type: 4, data: { content: content.slice(0, 2000), flags: EPHEMERAL, allowed_mentions: { parse: [] } } };
}

/** "Thinking…" for work that takes longer than Discord's 3 seconds; the reply is edited in later. */
export function deferredReply() {
  return { type: 5, data: { flags: EPHEMERAL } };
}

type ModalComponent = { type: number; custom_id?: string; value?: string; values?: string[] };
/** Pulls submitted values out of a modal, keyed by custom_id (Labels wrap one component each). */
export function modalValues(components: { type: number; component?: ModalComponent; components?: ModalComponent[] }[]) {
  const out: Record<string, string> = {};
  for (const row of components ?? []) {
    for (const c of row.component ? [row.component] : row.components ?? []) {
      if (!c.custom_id) continue;
      out[c.custom_id] = c.values?.[0] ?? c.value ?? "";
    }
  }
  return out;
}

export type DiscordUser = { id: string; username?: string; global_name?: string | null; member?: { nick?: string | null } };
type MentionContext = { guildId?: string; users?: DiscordUser[] };

function displayName(u: DiscordUser) {
  return u.member?.nick || u.global_name || u.username || "user";
}

function formatTimestamp(seconds: number, style: string) {
  const d = new Date(seconds * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const date = d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
  return style === "d" || style === "D" ? date : style === "t" || style === "T" ? `${time} UTC` : `${date}, ${time} UTC`;
}

/** Discord's <@id>, <#id>, <:emoji:id> and <t:…> tokens as readable text; the rest stays as written. */
export function resolveDiscordTokens(text: string, { guildId, users = [] }: MentionContext = {}) {
  const names = new Map(users.map((u) => [u.id, displayName(u)]));
  return text
    .replace(/<@!?(\d+)>/g, (_, id) => `@${names.get(id) ?? "user"}`)
    .replace(/<@&\d+>/g, "@role")
    .replace(/<#(\d+)>/g, (_, id) => (guildId ? `[#channel](https://discord.com/channels/${guildId}/${id})` : "#channel"))
    .replace(/<a?:(\w+):\d+>/g, ":$1:")
    .replace(/<\/([\w -]+):\d+>/g, "/$1")
    .replace(/<t:(-?\d+)(?::([tTdDfFR]))?>/g, (_, s, style = "f") => formatTimestamp(Number(s), style));
}

/**
 * Turns Discord-flavoured markdown into the GitHub markdown the site renders (react-markdown +
 * remark-gfm), so a cross-posted message looks the way it did in Discord. Code is left alone.
 */
export function discordToMarkdown(text: string, context: MentionContext = {}) {
  const out: string[] = [];
  let fenced = false;
  let quoteRest = false;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((raw, n) => {
    if (/^\s*```/.test(raw)) {
      fenced = !fenced;
      out.push(quoteRest ? `> ${raw}` : raw);
      return;
    }
    if (fenced) {
      out.push(quoteRest ? `> ${raw}` : raw);
      return;
    }
    let line = raw;
    // ">>> " quotes everything after it; "> " quotes just its line.
    const multi = /^>>> ?(.*)$/.exec(line);
    if (multi) {
      quoteRest = true;
      line = multi[1];
    }
    const quoted = quoteRest || /^> /.test(line);
    let body = quoteRest ? line : line.replace(/^> /, "");
    body = body.replace(/^-# /, ""); // subtext: no equivalent, keep the words
    // Outside inline code: underline and spoilers have no markdown equivalent, so keep the text.
    body = body
      .split(/(`+[^`]*`+)/)
      .map((part, i) =>
        i % 2
          ? part
          : resolveDiscordTokens(part, context)
              .replace(/__(.+?)__/g, "$1")
              .replace(/\|\|(.+?)\|\|/g, "$1"),
      )
      .join("");
    const next = lines[n + 1];
    // Discord shows every line break; markdown joins lines unless they end in two spaces.
    const hardBreak = next !== undefined && next.trim() !== "" && body.trim() !== "";
    out.push((quoted ? `> ${body}` : body) + (hardBreak ? "  " : ""));
    // A quote line followed by plain text would swallow it in markdown; end the quote.
    if (quoted && !quoteRest && next !== undefined && next.trim() !== "" && !/^>/.test(next)) out.push("");
  });
  return out.join("\n").trim();
}
