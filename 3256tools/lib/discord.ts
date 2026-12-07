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
} as const;
export const POST_MODAL = "post";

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

/** The update body for a cross-posted message: the (edited) text plus a link back to it. */
export function crossPostBody(text: string, url: string) {
  return `${text.trim()}\n\n[View on Discord](${url})`;
}

export type ProjectChoice = { id: string; title: string; status?: string };

/** Discord caps choices and select options at 25, with labels of at most 100 characters. */
export function projectChoices(projects: ProjectChoice[]) {
  return projects.slice(0, 25).map((p) => ({ name: p.title.slice(0, 100) || "Untitled", value: p.id }));
}

export function postModal(customId: string, projects: ProjectChoice[], text: string) {
  return {
    type: 9,
    data: {
      custom_id: customId,
      title: "Post to 3256tools",
      components: [
        {
          type: 18,
          label: "Project",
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
        {
          type: 18,
          label: "Update",
          description: "Edit before posting if you like. A link back to the message is added.",
          component: {
            type: 4,
            custom_id: "text",
            style: 2,
            max_length: 4000,
            required: true,
            ...(text.trim() ? { value: text.slice(0, 4000) } : {}),
          },
        },
      ],
    },
  };
}

/** A reply only the person who used the command sees. Mentions never ping anyone. */
export function reply(content: string) {
  return { type: 4, data: { content: content.slice(0, 2000), flags: EPHEMERAL, allowed_mentions: { parse: [] } } };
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
