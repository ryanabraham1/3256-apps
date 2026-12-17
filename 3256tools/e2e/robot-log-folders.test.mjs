// Folders in the team robot-log library, end to end on the local database (with the real
// folders migration): the Logs page groups recordings by folder, and a teammate moves one with
// "Move to folder…", drags one onto a folder, renames a folder (its subfolders follow) and deletes
// one (its recordings become unfiled, never deleted). A refused save is undone with a message.
// Run with `npm run test:e2e` (see e2e/README.md).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { e2eEnv, localDb, shotPath, testUserCookies } from "./helpers.mjs";

const TIMEOUT = 30_000;
let browser;
let base;
const hash = () => randomBytes(32).toString("hex");
const logs = {
  a: { sha256: hash(), name: "E2E folders A.wpilog", folder: null },
  b: { sha256: hash(), name: "E2E folders B.wpilog", folder: null },
  q: { sha256: hash(), name: "E2E folders Q.wpilog", folder: "E2E Week 2/Quals" },
};

before(async () => {
  base = e2eEnv().baseUrl;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  const { error } = await localDb()
    .from("robot_logs")
    .insert(Object.values(logs).map((l, i) => ({ ...l, size: 1024, status: "ready", created_at: new Date(Date.now() - i * 60_000).toISOString() })));
  assert.equal(error, null, error?.message);
});
after(async () => {
  await localDb().from("robot_logs").delete().in("sha256", Object.values(logs).map((l) => l.sha256));
  await browser?.close();
});

/** Each test recording's folder in the database. */
async function folders() {
  const { data, error } = await localDb().from("robot_logs").select("sha256,folder").in("sha256", Object.values(logs).map((l) => l.sha256));
  assert.equal(error, null, error?.message);
  return Object.fromEntries(Object.entries(logs).map(([key, l]) => [key, data.find((r) => r.sha256 === l.sha256)?.folder ?? null]));
}
async function eventually(check) {
  for (let i = 0; ; i++) {
    try {
      return await check();
    } catch (e) {
      if (i > 50) throw e;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

test("the database keeps folder names tidy and renames a folder with the folders inside it", async () => {
  const db = localDb();
  for (const bad of ["/E2E", "E2E/", "E2E//x", " E2E", "E2E /x", "x".repeat(81)]) {
    const { error } = await db.from("robot_logs").update({ folder: bad }).eq("sha256", logs.a.sha256);
    assert.ok(error, `"${bad}" was accepted`);
  }
  const renamed = await db.rpc("rename_robot_log_folder", { old_name: "E2E Week 2", new_name: "E2E Week 3" });
  assert.equal(renamed.error, null, renamed.error?.message);
  assert.equal(Number(renamed.data), 1);
  assert.equal((await folders()).q, "E2E Week 3/Quals");
  const tooLong = await db.rpc("rename_robot_log_folder", { old_name: "E2E Week 3", new_name: "x".repeat(78) });
  assert.ok(tooLong.error, "a subfolder past 80 characters is refused");
  assert.equal((await folders()).q, "E2E Week 3/Quals", "and nothing changed");
  await db.rpc("rename_robot_log_folder", { old_name: "E2E Week 3", new_name: "E2E Week 2" });
  const counts = await db.rpc("robot_log_folders");
  assert.equal(counts.error, null, counts.error?.message);
  assert.deepEqual(counts.data.filter((r) => r.folder.startsWith("E2E")).map((r) => [r.folder, Number(r.logs)]), [["E2E Week 2/Quals", 1]]);
});

test("teammates organize the library into folders on the Logs page", { timeout: 6 * TIMEOUT }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  await context.addCookies(await testUserCookies());
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  const library = page.getByRole("complementary", { name: "Team recordings" });
  const header = (name) => library.getByRole("button", { name: new RegExp(`^${name}, \\d+ recordings?$`) });
  try {
    await page.goto(`${base}/logs`);
    // Folders in name order, with the parent of a nested folder; unfiled recordings after them.
    await header("E2E Week 2").waitFor();
    await header("E2E Week 2/Quals").waitFor();
    await header("Unfiled").waitFor();
    await library.getByText("E2E folders Q").waitFor();
    await page.screenshot({ path: shotPath("robot-log-folders-1-grouped") });

    // Move to folder…: type a new folder.
    await library.getByRole("button", { name: `Move ${logs.a.name} to a folder` }).click();
    const dialog = page.getByRole("dialog", { name: `Move ${logs.a.name} to a folder` });
    await dialog.getByRole("combobox", { name: "Folder name" }).fill("  E2E Match day ");
    await page.screenshot({ path: shotPath("robot-log-folders-2-move-dialog") });
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    await header("E2E Match day").waitFor();
    await eventually(async () => assert.equal((await folders()).a, "E2E Match day"));

    // Drag a recording onto a folder header.
    await library.getByRole("button", { name: /^E2E folders B/ }).dragTo(header("E2E Match day"));
    await eventually(async () => assert.equal((await folders()).b, "E2E Match day"));
    await library.getByRole("button", { name: "E2E Match day, 2 recordings" }).waitFor();

    // Collapse a folder: its recordings and subfolders hide.
    await header("E2E Week 2").click();
    assert.equal(await header("E2E Week 2").getAttribute("aria-expanded"), "false");
    await header("E2E Week 2/Quals").waitFor({ state: "detached" });
    await header("E2E Week 2").click();
    await header("E2E Week 2/Quals").waitFor();

    // Rename a folder: the folder inside it moves along.
    await library.getByRole("button", { name: "Folder actions for E2E Week 2", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rename folder…" }).click();
    const rename = page.getByRole("dialog", { name: "Rename E2E Week 2" });
    await rename.getByRole("combobox", { name: "New folder name" }).fill("E2E Champs");
    await rename.getByRole("button", { name: "Rename", exact: true }).click();
    await header("E2E Champs/Quals").waitFor();
    await eventually(async () => assert.equal((await folders()).q, "E2E Champs/Quals"));

    // A refused save is undone, with a message.
    await page.route("**/api/robot-logs", (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Database offline" }) })
        : route.fallback(),
    );
    await library.getByRole("button", { name: `Move ${logs.q.name} to a folder` }).click();
    const failing = page.getByRole("dialog", { name: `Move ${logs.q.name} to a folder` });
    await failing.getByRole("button", { name: "Remove from folder" }).click();
    await page.getByRole("alert").filter({ hasText: "Couldn't move E2E folders Q.wpilog: Database offline" }).waitFor();
    await header("E2E Champs/Quals").waitFor();
    assert.equal((await folders()).q, "E2E Champs/Quals");
    await page.unroute("**/api/robot-logs");
    await page.screenshot({ path: shotPath("robot-log-folders-3-rolled-back") });

    // Delete a folder: its recordings become unfiled and stay in the library.
    await library.getByRole("button", { name: "Folder actions for E2E Match day" }).click();
    await page.getByRole("menuitem", { name: "Delete folder…" }).click();
    await page.getByRole("dialog", { name: "Delete the folder E2E Match day?" }).getByRole("button", { name: "Delete folder" }).click();
    await header("E2E Match day").waitFor({ state: "detached" });
    await eventually(async () => {
      const now = await folders();
      assert.equal(now.a, null);
      assert.equal(now.b, null);
    });
    await library.getByText("E2E folders A").waitFor();
    await page.screenshot({ path: shotPath("robot-log-folders-4-after-delete") });

    // Reloaded, the library shows what the server saved.
    await page.reload();
    await header("E2E Champs/Quals").waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
