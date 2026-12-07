// The Discord bot (app/api/discord/route.ts) end to end: requests signed like Discord's
// (with the throwaway key run.mjs made), linking an account on /discord/link in the
// browser, then /update and "Post to 3256tools" saving project updates.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, sign } from "node:crypto";
import { chromium } from "playwright";
import { e2eEnv, localDb, shotPath, testUserCookies, TEST_USER } from "./helpers.mjs";

const TIMEOUT = 30_000;
const DISCORD_USER = { id: "100000000000000001", username: "e2e-discord", global_name: "E2E Discord" };
const OTHER_USER = { id: "100000000000000002", username: "someone-else" };
const GUILD = "200000000000000001";
const CHANNEL = "300000000000000001";
const PROJECT = { id: "e2e00000-0000-4000-8000-0000000000f1", title: "E2E Drivetrain" };
let browser;
let base;

before(async () => {
  base = e2eEnv().baseUrl;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  const { error } = await localDb()
    .from("work_items")
    .insert({ id: PROJECT.id, kind: "project", title: PROJECT.title, data: { status: "In progress" } });
  assert.equal(error, null);
});

after(async () => {
  await browser?.close();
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

test("Post to 3256tools cross-posts a message through the modal", async () => {
  const message = { id: "400000000000000001", content: "Belly pan cut and deburred", author: OTHER_USER };
  const { json: modal } = await discord({
    type: 2,
    data: { type: 3, name: "Post to 3256tools", target_id: message.id, resolved: { messages: { [message.id]: message } } },
  });
  assert.equal(modal.type, 9);
  const [select, text] = modal.data.components.map((c) => c.component);
  assert.ok(select.options.some((o) => o.value === PROJECT.id));
  assert.equal(text.value, message.content);

  const { json } = await discord({
    type: 5,
    data: {
      custom_id: modal.data.custom_id,
      components: [
        { type: 18, component: { type: 3, custom_id: "project", values: [PROJECT.id] } },
        { type: 18, component: { type: 4, custom_id: "text", value: "Belly pan cut and deburred (edited)" } },
      ],
    },
  });
  assert.match(json.data.content, /Posted to/);
  const last = (await updates()).at(-1);
  assert.equal(
    last.body,
    `Belly pan cut and deburred (edited)\n\n[View on Discord](https://discord.com/channels/${GUILD}/${CHANNEL}/${message.id})`,
  );
  assert.equal(last.actor, "E2E Tester", "the author isn't linked, so it's credited to whoever posted it");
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
