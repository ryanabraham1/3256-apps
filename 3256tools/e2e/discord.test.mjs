// The Discord bot (app/api/discord/route.ts) end to end: requests signed like Discord's
// (with the throwaway key run.mjs made), linking an account on /discord/link in the
// browser, then /update and "Post to 3256tools" saving project updates.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, sign } from "node:crypto";
import http from "node:http";
import { chromium } from "playwright";
import { e2eEnv, localDb, shotPath, testUserCookies, TEST_USER } from "./helpers.mjs";

const TIMEOUT = 30_000;
const DISCORD_USER = { id: "100000000000000001", username: "e2e-discord", global_name: "E2E Discord" };
const OTHER_USER = { id: "100000000000000002", username: "someone-else" };
const GUILD = "200000000000000001";
const CHANNEL = "300000000000000001";
const PROJECT = { id: "e2e00000-0000-4000-8000-0000000000f1", title: "E2E Drivetrain" };
/** A 1×1 PNG, as an attached image. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
let browser;
let base;
let catcher;
/** What the app posted to its Discord webhooks, as [channel, payload]. */
const posted = [];

/** Waits (up to 5 s) for the app's after-response Discord posts to a channel that match. */
async function postsTo(channel, match = () => true, count = 1) {
  const found = () => posted.filter(([c, body]) => c === channel && match(body)).map(([, body]) => body);
  for (let n = 0; n < 50 && found().length < count; n++) await new Promise((r) => setTimeout(r, 100));
  return found();
}

before(async () => {
  base = e2eEnv().baseUrl;
  catcher = http.createServer((req, res) => {
    // Stands in for Discord's CDN: a message's attachments.
    if (req.method === "GET" && req.url.startsWith("/api/files/")) {
      if (req.url.endsWith("missing.png")) return res.writeHead(404).end();
      return res.writeHead(200, { "Content-Type": "image/png" }).end(PNG);
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      posted.push([new URL(req.url, "http://localhost").pathname.slice(1), JSON.parse(body || "{}")]);
      res.writeHead(204).end();
    });
  });
  await new Promise((r) => catcher.listen(Number(process.env.E2E_WEBHOOK_PORT), "127.0.0.1", r));
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  const { error } = await localDb()
    .from("work_items")
    .insert({ id: PROJECT.id, kind: "project", title: PROJECT.title, data: { status: "In progress" } });
  assert.equal(error, null);
});

after(async () => {
  await browser?.close();
  catcher?.close();
});

/** POSTs an interaction to the bot, signed the way Discord signs it. */
async function discord(interaction, { user = DISCORD_USER, signed = true } = {}) {
  const body = JSON.stringify({ guild_id: GUILD, channel_id: CHANNEL, member: { user }, ...interaction });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = createPrivateKey(process.env.E2E_DISCORD_PRIVATE_KEY);
  const headers = { "Content-Type": "application/json", "X-Signature-Timestamp": timestamp };
  headers["X-Signature-Ed25519"] = signed
    ? sign(null, Buffer.from(timestamp + body), key).toString("hex")
    : "00".repeat(64);
  const res = await fetch(`${base}/api/discord`, { method: "POST", headers, body });
  return { status: res.status, json: res.ok ? await res.json() : null };
}

const updateCommand = (project, text) => ({
  type: 2,
  data: { type: 1, name: "update", options: [{ name: "project", value: project }, { name: "text", value: text }] },
});

async function updates() {
  const { data } = await localDb()
    .from("work_events")
    .select("body,actor,actor_id")
    .eq("item_id", PROJECT.id)
    .eq("type", "update")
    .order("created_at");
  return data ?? [];
}

async function memberId() {
  const { data } = await localDb().from("work_access").select("member_id,discord_id").eq("email", TEST_USER.email).single();
  return data;
}

test("refuses requests Discord didn't sign, and answers Discord's ping", async () => {
  assert.equal((await discord({ type: 1 }, { signed: false })).status, 401);
  assert.deepEqual((await discord({ type: 1 })).json, { type: 1 });
});

test("an unlinked Discord user can't post", async () => {
  const { json } = await discord(updateCommand(PROJECT.id, "Should not save"));
  assert.match(json.data.content, /run `\/link`/);
  assert.equal(json.data.flags, 64, "only they see it");
  assert.deepEqual(await updates(), []);
});

test("/link gives a link that connects the account after sign-in", async () => {
  const { json } = await discord({ type: 2, data: { type: 1, name: "link" } });
  const url = new URL(json.data.content.match(/https?:\/\/\S+/)[0]);
  assert.equal(url.pathname, "/discord/link");

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies(await testUserCookies());
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  try {
    await page.goto(base + url.pathname + url.search, { waitUntil: "domcontentloaded" });
    await page.getByText(DISCORD_USER.global_name, { exact: true }).waitFor();
    await page.screenshot({ path: shotPath("discord-link"), fullPage: true });
    await page.getByRole("button", { name: "Link account" }).click();
    await page.getByRole("status").getByText("Linked.").waitFor();
    await page.screenshot({ path: shotPath("discord-linked"), fullPage: true });
    assert.equal((await memberId()).discord_id, DISCORD_USER.id);

    // A tampered token is refused.
    await page.goto(`${base}/discord/link?token=${url.searchParams.get("token")}x`, { waitUntil: "domcontentloaded" });
    await page.getByRole("alert").getByText("That link has expired.", { exact: false }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("/update suggests projects and posts as the linked member", async () => {
  const { json: complete } = await discord({
    type: 4,
    data: { type: 1, name: "update", options: [{ name: "project", value: "drive", focused: true }] },
  });
  assert.deepEqual(complete, { type: 8, data: { choices: [{ name: PROJECT.title, value: PROJECT.id }] } });
  const { json: hidden } = await discord(
    { type: 4, data: { type: 1, name: "update", options: [{ name: "project", value: "", focused: true }] } },
    { user: OTHER_USER },
  );
  assert.deepEqual(hidden.data.choices, [], "unlinked users don't see project names");

  const { json } = await discord(updateCommand(PROJECT.id, "Swerve modules mounted"));
  assert.match(json.data.content, /Posted to \*\*E2E Drivetrain\*\*/);
  const { member_id } = await memberId();
  assert.deepEqual(await updates(), [{ body: "Swerve modules mounted", actor: "E2E Tester", actor_id: member_id }]);
});

/** Opens the Post to 3256tools form on a message and submits it for the e2e project. */
async function postMessage(message) {
  const { json: modal } = await discord({
    type: 2,
    data: { type: 3, name: "Post to 3256tools", target_id: message.id, resolved: { messages: { [message.id]: message } } },
  });
  assert.equal(modal.type, 9);
  const [preview, label] = modal.data.components;
  assert.ok(label.component.options.some((o) => o.value === PROJECT.id));
  const { json } = await discord({
    type: 5,
    application_id: "500000000000000001",
    token: "e2e-interaction-token",
    data: {
      custom_id: modal.data.custom_id,
      components: [preview, { type: 18, component: { type: 3, custom_id: "project", values: [PROJECT.id] } }],
    },
  });
  return { preview, json };
}

test("Post to 3256tools posts the whole message, formatting and all", async () => {
  const message = { id: "400000000000000001", content: "**Belly pan** cut\nand deburred", author: OTHER_USER };
  const { preview, json } = await postMessage(message);
  assert.equal(preview.content, message.content, "the form previews the message instead of asking for text");
  assert.match(json.data.content, /Posted to/);
  const last = (await updates()).at(-1);
  assert.equal(
    last.body,
    `**Belly pan** cut  \nand deburred\n\n[View on Discord](https://discord.com/channels/${GUILD}/${CHANNEL}/${message.id})`,
  );
  assert.equal(last.actor, "E2E Tester", "the author isn't linked, so it's credited to whoever posted it");
});

test("Post to 3256tools copies a message's images onto the site", async () => {
  const cdn = `http://127.0.0.1:${process.env.E2E_WEBHOOK_PORT}/api/files`;
  const message = {
    id: "400000000000000002",
    content: "Intake mounted",
    author: OTHER_USER,
    attachments: [
      { id: "1", filename: "intake.png", url: `${cdn}/intake.png`, size: PNG.length, content_type: "image/png" },
      { id: "2", filename: "gone.png", url: `${cdn}/missing.png`, size: 10, content_type: "image/png" },
      { id: "3", filename: "evil.png", url: "https://example.com/evil.png", size: 10, content_type: "image/png" },
    ],
  };
  posted.length = 0;
  const { preview, json } = await postMessage(message);
  assert.equal(preview.content, "Intake mounted\n-# + 3 attachments");
  assert.equal(json.type, 5, "copying files is deferred past Discord's 3 seconds");

  const [edit] = await postsTo("api/webhooks/500000000000000001/e2e-interaction-token/messages/@original");
  assert.match(edit.content, /Posted to \*\*E2E Drivetrain\*\*/);
  assert.match(edit.content, /2 attachments couldn't be copied/, "missing files and files off Discord's CDN are skipped");
  const body = (await updates()).at(-1).body;
  const [, href] = /^Intake mounted\n\n!\[intake\.png\]\((\/api\/work\/files\/discord-[a-f0-9]{64})\)\n\n\[View on Discord\]/.exec(body) ?? [];
  assert.ok(href, body);

  // Signed-in teammates can open the copy; nobody else can.
  assert.notEqual((await fetch(`${base}${href}`, { redirect: "manual" })).status, 200);
  const context = await browser.newContext({ baseURL: base });
  try {
    await context.addCookies(await testUserCookies());
    const res = await context.request.get(href);
    assert.equal(res.status(), 200);
    assert.deepEqual(await res.body(), PNG);
  } finally {
    await context.close();
  }
});

const command = (name, options = [], extra = {}) => ({
  type: 2,
  data: { type: 1, name, options: options.map(([n, value]) => ({ name: n, value })), ...extra },
});

test("/task and Make a task create tasks; /blocked and /mytasks work on them", async () => {
  const db = localDb();
  const { member_id } = await memberId();
  const { json } = await discord(
    command("task", [["title", "E2E mount the camera"], ["project", PROJECT.id], ["assignee", DISCORD_USER.id], ["priority", 2]], {
      resolved: { users: { [DISCORD_USER.id]: DISCORD_USER } },
    }),
  );
  assert.match(json.data.content, /^Created \*\*[A-Z]+-\d+\*\* E2E mount the camera/);
  assert.equal(json.data.flags, 64);
  const { data: task } = await db.from("work_items").select("id,data").eq("title", "E2E mount the camera").single();
  assert.deepEqual(
    { project: task.data.project, assignee: task.data.assignee, priority: task.data.priority, status: task.data.status },
    { project: PROJECT.id, assignee: member_id, priority: 2, status: "Todo" },
  );

  // Someone who hasn't linked can't be assigned.
  const { json: refused } = await discord(command("task", [["title", "E2E nope"], ["assignee", OTHER_USER.id]]));
  assert.match(refused.data.content, /hasn't linked/);

  const { json: picks } = await discord({
    type: 4,
    data: { type: 1, name: "blocked", options: [{ name: "task", value: "camera", focused: true }] },
  });
  assert.equal(picks.data.choices[0].value, task.id);
  await discord(command("blocked", [["task", task.id], ["reason", "Waiting on M3 screws"]]));
  const blocked = async () => (await db.from("work_items").select("data").eq("id", task.id).single()).data.data.blocked;
  assert.equal(await blocked(), "Waiting on M3 screws");

  const { json: mine } = await discord(command("mytasks"));
  assert.match(mine.data.content, /E2E mount the camera · ⛔ Waiting on M3 screws/);
  await discord(command("blocked", [["task", task.id]]));
  assert.equal(await blocked(), "");

  const message = { id: "400000000000000002", content: "**Intake** jams on the left\n<@100000000000000001> can you look?", author: OTHER_USER, mentions: [DISCORD_USER] };
  const { json: form } = await discord({
    type: 2,
    data: { type: 3, name: "Make a task", target_id: message.id, resolved: { messages: { [message.id]: message } } },
  });
  assert.equal(form.type, 9);
  const fields = Object.fromEntries(form.data.components.map((c) => [c.component.custom_id, c.component]));
  assert.equal(fields.title.value, "Intake jams on the left");
  assert.equal(fields.details.value, "**Intake** jams on the left\n@E2E Discord can you look?");
  const { json: made } = await discord({
    type: 5,
    data: {
      custom_id: form.data.custom_id,
      components: [
        { type: 18, component: { type: 4, custom_id: "title", value: "E2E fix the intake" } },
        { type: 18, component: { type: 3, custom_id: "project", values: [] } },
        { type: 18, component: { type: 5, custom_id: "assignee", values: [DISCORD_USER.id] } },
        { type: 18, component: { type: 4, custom_id: "details", value: fields.details.value } },
      ],
    },
  });
  assert.match(made.data.content, /^Created/);
  const { data: fromMessage } = await db.from("work_items").select("id,data").eq("title", "E2E fix the intake").single();
  assert.equal(fromMessage.data.assignee, member_id);
  assert.equal(fromMessage.data.project, undefined);
  assert.equal(
    fromMessage.data.description,
    `**Intake** jams on the left  \n@E2E Discord can you look?\n\n[View on Discord](https://discord.com/channels/${GUILD}/${CHANNEL}/${message.id})`,
  );

  await db.from("work_items").delete().in("id", [task.id, fromMessage.id]);
});

test("/robot-issue logs a pit issue and /battery lists and moves batteries", async () => {
  const db = localDb();
  const { json } = await discord(command("robot-issue", [["title", "E2E chain skipped"], ["severity", "major"], ["area", "Drivetrain"]]));
  assert.match(json.data.content, /Logged robot issue \*\*E2E chain skipped\*\* \(major\)/);
  const { data: issue } = await db.from("pit_problems").select("id,severity,area,status,reported_by").eq("title", "E2E chain skipped").single();
  assert.deepEqual(
    { severity: issue.severity, area: issue.area, status: issue.status, by: issue.reported_by },
    { severity: "major", area: "Drivetrain", status: "open", by: "E2E Tester" },
  );
  await db.from("pit_problems").delete().eq("id", issue.id);

  const { json: list } = await discord(command("battery"));
  assert.match(list.data.content, /\*\*Ready\*\* \(1\): E2E-01/);
  assert.match(list.data.content, /\*\*Charging\*\* \(1\): E2E-02/);
  const { json: moved } = await discord(command("battery", [["battery", "E2E-01"], ["state", "in_robot"]]));
  assert.match(moved.data.content, /E2E-01\*\*: Ready → \*\*In robot\*\*/);
  const state = async () => (await db.from("batteries").select("state").eq("name", "E2E-01").single()).data.state;
  assert.equal(await state(), "in_robot");
  // Put it back for the tutorials, which point at a ready battery.
  await discord(command("battery", [["battery", "E2E-01"], ["state", "ready"]]));
  assert.equal(await state(), "ready");
});

test("Discord posts: /update to updates, assignment pings to tasks, robot issues to pit", async () => {
  const db = localDb();
  // A second, linked teammate to be pinged.
  const TEAMMATE = { id: "100000000000000003", username: "e2e-teammate" };
  const { data: mate } = await db.from("work_items").insert({ kind: "member", title: "E2E Teammate", data: {} }).select("id").single();
  await db.from("work_access").insert({ email: "e2e-teammate@example.com", role: "member", member_id: mate.id, discord_id: TEAMMATE.id });
  posted.length = 0;

  const markdown = "### Gearbox\n- **Assembled**\n- Printed spacers";
  await discord(updateCommand(PROJECT.id, markdown));
  const [update] = await postsTo("updates", (b) => b.content?.includes(markdown));
  assert.equal(update.content, `## Project update: E2E Drivetrain\n*By E2E Tester*\n\n${markdown}`);
  assert.deepEqual(update.allowed_mentions, { parse: [] });

  const longUpdate = "Long update ".repeat(250).trim();
  await discord(updateCommand(PROJECT.id, longUpdate));
  const chunks = await postsTo("updates", (b) => b.content?.includes("Long update"), 2);
  assert.equal(chunks.length, 2);
  assert.equal(chunks.map((b) => b.content).join(""), `## Project update: E2E Drivetrain\n*By E2E Tester*\n\n${longUpdate}`);
  for (const chunk of chunks) {
    assert.ok(chunk.content.length <= 2000);
    assert.equal(chunk.embeds, undefined);
    assert.deepEqual(chunk.allowed_mentions, { parse: [] });
  }

  // Giving yourself a task pings no one; giving it to a teammate pings them.
  await discord(command("task", [["title", "E2E self task"], ["assignee", DISCORD_USER.id]]));
  await discord(command("task", [["title", "E2E their task"], ["assignee", TEAMMATE.id]]));
  const [ping] = await postsTo("tasks", (b) => b.content?.includes("E2E their task"));
  assert.match(ping.content, /^<@100000000000000003> you were assigned \*\*\[[A-Z]+-\d+\]\(<.*\/work\/issues\/[0-9a-f-]+>\)\*\* E2E their task/);
  assert.deepEqual(ping.allowed_mentions, { users: [TEAMMATE.id] });
  assert.deepEqual(await postsTo("tasks", (b) => b.content?.includes("E2E self task")), [], "no ping for a self-assigned task");

  await discord(command("robot-issue", [["title", "E2E bumper loose"], ["severity", "critical"], ["match", "Q7"]]));
  const [pit] = await postsTo("pit", (b) => b.embeds?.[0]?.title === "Robot issue: E2E bumper loose");
  assert.equal(pit.embeds[0].title, "Robot issue: E2E bumper loose");
  assert.deepEqual(pit.embeds[0].fields.map((f) => f.value), ["Critical", "Q7"]);
  assert.equal(pit.embeds[0].footer.text, "E2E Tester");

  await db.from("pit_problems").delete().eq("title", "E2E bumper loose");
  await db.from("work_items").delete().in("title", ["E2E self task", "E2E their task"]);
  await db.from("work_access").delete().eq("email", "e2e-teammate@example.com");
});

test("unlinking stops the bot posting for that Discord account", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies(await testUserCookies());
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  try {
    await page.goto(`${base}/discord/link`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Unlink Discord" }).click();
    await page.getByRole("status").getByText("Unlinked.").waitFor();
    assert.equal((await memberId()).discord_id, null);
  } finally {
    await context.close();
  }
  const { json } = await discord(updateCommand(PROJECT.id, "Should not save"));
  assert.match(json.data.content, /run `\/link`/);
});
