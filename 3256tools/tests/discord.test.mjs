import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  crossPostBody,
  modalValues,
  postModal,
  postModalId,
  readLinkToken,
  readPostModalId,
  signLinkToken,
  verifyDiscordRequest,
} from "../lib/discord.ts";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicHex = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex");
const now = 1_800_000_000;
const signed = (ts, body) => sign(null, Buffer.from(ts + body), privateKey).toString("hex");

test("accepts only requests Discord signed, recently", () => {
  const body = '{"type":1}';
  const ts = String(now);
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), ts, body, now), true);
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), ts, '{"type":2}', now), false, "tampered body");
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), String(now + 1), body, now), false, "other timestamp");
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), ts, body, now + 600), false, "replayed later");
  assert.equal(verifyDiscordRequest(publicHex, null, ts, body, now), false);
  assert.equal(verifyDiscordRequest(publicHex, "00".repeat(64), ts, body, now), false);
  assert.equal(verifyDiscordRequest("nope", signed(ts, body), ts, body, now), false);
});

test("link tokens prove the Discord user and expire", () => {
  const claim = { id: "123456789012345678", name: "Ryan" };
  const token = signLinkToken("secret", claim, now);
  assert.deepEqual(readLinkToken("secret", token, now + 60), claim);
  assert.equal(readLinkToken("other", token, now), null, "wrong secret");
  assert.equal(readLinkToken("secret", token, now + 16 * 60), null, "expired");
  const [payload, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ d: "999999999999999999", n: "x", e: now + 900 })).toString("base64url");
  assert.equal(readLinkToken("secret", `${forged}.${mac}`, now), null, "swapped payload");
  assert.equal(readLinkToken("secret", `${payload}.${mac}.x`, now), null);
  assert.equal(readLinkToken("secret", "garbage", now), null);
});

test("the cross-post modal round-trips its message and values", () => {
  const id = postModalId("111111111111111111", "222222222222222222");
  assert.deepEqual(readPostModalId(id), { messageId: "111111111111111111", authorId: "222222222222222222" });
  assert.equal(readPostModalId("post:abc:def"), null);
  assert.equal(readPostModalId("other:111111111111111111:222222222222222222"), null);

  const projects = Array.from({ length: 30 }, (_, n) => ({ id: `p${n}`, title: "x".repeat(150), status: "In progress" }));
  const modal = postModal(id, projects, "Swerve modules mounted", 2);
  const [preview, label] = modal.data.components;
  assert.equal(preview.type, 10, "the message is previewed, not edited");
  assert.equal(preview.content, "Swerve modules mounted\n-# + 2 attachments");
  assert.equal(label.component.options.length, 25, "Discord allows 25 options");
  assert.equal(label.component.options[0].label.length, 100);
  assert.equal(modal.data.components.length, 2, "no text box: the whole message is posted");
  assert.equal(postModal(id, projects, "  ").data.components[0].content, "-# (no text)", "a text display can't be empty");
  assert.ok(postModal(id, projects, "x".repeat(5000)).data.components[0].content.length <= 1501);

  assert.deepEqual(
    modalValues([
      { type: 18, component: { type: 3, custom_id: "project", values: ["p3"] } },
      { type: 18, component: { type: 4, custom_id: "text", value: "Done" } },
    ]),
    { project: "p3", text: "Done" },
  );
  assert.equal(
    crossPostBody("  Mounted \n", "https://discord.com/channels/1/2/3"),
    "Mounted\n\n[View on Discord](https://discord.com/channels/1/2/3)",
  );
  const files = [
    { name: "pan[1].jpg", href: "/api/work/files/discord-aa", image: true },
    { name: "plan.pdf", href: "/api/work/files/discord-bb", image: false },
  ];
  assert.equal(
    crossPostBody("Mounted", "https://d/1", files),
    "Mounted\n\n![pan\\[1\\].jpg](/api/work/files/discord-aa)\n\n[📎 plan.pdf](/api/work/files/discord-bb)\n\n[View on Discord](https://d/1)",
  );
  assert.equal(crossPostBody("", "https://d/1", files.slice(1)), "[📎 plan.pdf](/api/work/files/discord-bb)\n\n[View on Discord](https://d/1)");
});

test("Discord formatting becomes the markdown the site renders", async () => {
  const { discordToMarkdown, resolveDiscordTokens } = await import("../lib/discord.ts");
  const users = [{ id: "111111111111111111", username: "ryan", global_name: "Ryan", member: { nick: "Ry" } }];
  // Every Discord line break is kept.
  assert.equal(discordToMarkdown("line one\nline two\n\npara"), "line one  \nline two\n\npara");
  // A "> " quote covers only its own line; ">>> " covers the rest.
  assert.equal(discordToMarkdown("> quoted\nnot quoted"), "> quoted  \n\nnot quoted");
  assert.equal(discordToMarkdown(">>> a\nb"), "> a  \n> b");
  // Same syntax passes through; Discord-only syntax keeps its text.
  assert.equal(discordToMarkdown("**bold** *it* ~~gone~~ __under__ ||secret||"), "**bold** *it* ~~gone~~ under secret");
  assert.equal(discordToMarkdown("-# small print"), "small print");
  assert.equal(discordToMarkdown("# Title\n- one\n- two"), "# Title  \n- one  \n- two");
  // Code is left exactly as written, including __ and line breaks.
  assert.equal(discordToMarkdown("`__init__`"), "`__init__`");
  assert.equal(discordToMarkdown("```py\ndef __init__():\n  pass\n```"), "```py\ndef __init__():\n  pass\n```");
  // Mentions, channels, emoji and timestamps.
  assert.equal(
    resolveDiscordTokens("<@111111111111111111> <@!222222222222222222> <@&3> <#444> <:shipit:555> <t:1800000000:D>", {
      guildId: "9",
      users,
    }),
    "@Ry @user @role [#channel](https://discord.com/channels/9/444) :shipit: Jan 15, 2027",
  );
  assert.equal(discordToMarkdown("hi <@111111111111111111>", { users }), "hi @Ry");
});

test("Make a task fills its form from the message", async () => {
  const { taskModal, taskModalId, readTaskModalId, titleFromMessage, DISCORD_COMMANDS } = await import("../lib/discord.ts");
  assert.equal(titleFromMessage("\n## **Intake** jams on the _left_ side\nmore"), "Intake jams on the left side");
  assert.equal(titleFromMessage("- [ ] buy bolts"), "[ ] buy bolts");
  assert.equal(titleFromMessage(""), "");
  assert.deepEqual(readTaskModalId(taskModalId("111111111111111111")), { messageId: "111111111111111111" });
  assert.equal(readTaskModalId("post:111111111111111111:222222222222222222"), null);

  const modal = taskModal(taskModalId("111111111111111111"), [{ id: "p1", title: "Drivetrain" }], "Fix the intake\nIt jams");
  const fields = modal.data.components.map((c) => [c.label, c.component.type, c.component.required]);
  assert.deepEqual(fields, [["Title", 4, true], ["Project", 3, false], ["Assignee", 5, false], ["Details", 4, false]]);
  assert.equal(modal.data.components[0].component.value, "Fix the intake");
  // A select with no options is refused by Discord, so no projects means no picker.
  assert.deepEqual(taskModal("task:1", [], "x").data.components.map((c) => c.label), ["Title", "Assignee", "Details"]);

  // Discord limits: names, descriptions, option counts.
  for (const c of DISCORD_COMMANDS) {
    assert.ok(c.name.length <= 32, c.name);
    if (c.type === 1) assert.match(c.name, /^[a-z0-9-]+$/);
    if ("description" in c) assert.ok(c.description.length <= 100, c.name);
    for (const o of c.options ?? []) assert.ok(o.description.length <= 100, `${c.name}.${o.name}`);
  }
});
