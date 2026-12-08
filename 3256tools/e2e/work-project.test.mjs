import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { e2eEnv, localDb, shotPath, TEST_USER, testUserCookies } from "./helpers.mjs";

test("Work: one click opens project Tasks from Cards and Timeline", async () => {
  const { baseUrl } = e2eEnv();
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1210, height: 916 }, colorScheme: "dark" });
    await context.addCookies(await testUserCookies());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const project = page.getByRole("button", { name: /E2E intake project/ });
    const tabs = page.getByRole("navigation", { name: "Project views" });
    const tasks = tabs.getByRole("button", { name: /^Tasks/ });

    await page.goto(`${baseUrl}/work/projects`);
    await project.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Preview project" }).click();
    await page.getByRole("complementary", { name: "E2E intake project project preview" }).waitFor();
    await page.getByRole("button", { name: "Close project preview" }).click();
    await project.click();
    await page.waitForURL("**/work/projects/e2e00000-0000-4000-8000-0000000000a2");
    await page.getByText("E2E check roller clearance", { exact: true }).waitFor();
    assert.equal(await tasks.getAttribute("aria-current"), "page");
    await page.screenshot({ path: shotPath("project-tasks-laptop-dark") });

    const details = tabs.getByRole("button", { name: "Properties" });
    await details.click();
    assert.equal(await details.getAttribute("aria-expanded"), "false");
    assert.equal(await page.getByRole("heading", { name: "Properties", exact: true }).count(), 0);
    await details.click();
    await page.getByRole("heading", { name: "Properties", exact: true }).waitFor();

    await tabs.getByRole("button", { name: "Overview" }).click();
    await page.getByRole("heading", { name: "E2E intake project", exact: true }).waitFor();

    await page.goBack();
    await page.waitForURL("**/work/projects");
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    await project.click();
    await page.waitForURL("**/work/projects/e2e00000-0000-4000-8000-0000000000a2");
    await page.getByText("E2E check roller clearance", { exact: true }).waitFor();
    assert.equal(await tasks.getAttribute("aria-current"), "page");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("Work on a small phone: one project action and reachable task and property controls", async () => {
  const { baseUrl } = e2eEnv();
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
    await context.addCookies(await testUserCookies());
    const page = await context.newPage();
    await page.goto(`${baseUrl}/work/projects`);

    const create = page.getByRole("button", { name: "New project", exact: true });
    const project = page.getByRole("button", { name: /E2E intake project/ });
    await project.waitFor();
    assert.equal(await create.count(), 1);
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    assert.equal(await create.count(), 1);
    await page.getByText("Scroll sideways to see more", { exact: false }).waitFor();
    const timeline = page.getByRole("region", { name: "Project timeline" });
    const startingPosition = await timeline.evaluate((el) => el.scrollLeft);
    await timeline.press("ArrowRight");
    await page.waitForFunction((start) => document.querySelector('[aria-label="Project timeline"]').scrollLeft > start, startingPosition);
    assert.ok((await project.boundingBox()).height >= 44, "the timeline project name is a full-size touch target");
    await project.click();
    const projectName = page.getByText("E2E intake project", { exact: true });
    assert.ok(await projectName.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), "the project name is readable");
    const task = page.getByText("E2E check roller clearance", { exact: true });
    await task.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const taskBox = await task.boundingBox();
    assert.ok(taskBox.y + taskBox.height <= 700, "the first task title fits in the initial viewport");

    const properties = page.getByRole("button", { name: "Properties", exact: true });
    assert.equal(await properties.getAttribute("aria-expanded"), "false");
    await properties.press("Enter");
    const heading = page.getByRole("heading", { name: "Properties", exact: true });
    await heading.waitFor();
    await page.waitForFunction(() => document.activeElement?.tagName === "H2" && document.activeElement.textContent === "Properties");
    assert.equal(await properties.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Tab");
    const close = page.getByRole("button", { name: "Close properties" });
    assert.ok(await close.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Space");
    await heading.waitFor({ state: "hidden" });
    assert.equal(await properties.getAttribute("aria-expanded"), "false");
    assert.ok(await properties.evaluate((el) => el === document.activeElement));

    const statuses = page.getByRole("group", { name: "Filter tasks by status" });
    const all = statuses.getByRole("button", { name: /^All/ });
    const todo = statuses.getByRole("button", { name: /^To do/ });
    await all.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.ok(await todo.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Space");
    assert.equal(await todo.getAttribute("aria-pressed"), "true");
    assert.equal(await all.getAttribute("aria-pressed"), "false");
    await all.press("Enter");
    assert.equal(await all.getAttribute("aria-pressed"), "true");
    await task.waitFor();

    await page.getByRole("button", { name: "View options" }).press("Enter");
    for (const value of ["Sort: Priority", "Group: Status"]) {
      const text = page.getByText(value, { exact: true });
      await text.waitFor();
      assert.ok(await text.evaluate((el) => el.scrollWidth <= el.clientWidth), value);
    }
    await page.screenshot({ path: shotPath("project-tasks-small-phone-view") });
  } finally {
    await browser.close();
  }
});

test("Work updates: the author can delete their own update and an admin can delete anyone's", async () => {
  const { baseUrl } = e2eEnv();
  const db = localDb();
  const PROJECT = "e2e00000-0000-4000-8000-0000000000a2";
  const { data: me } = await db.from("work_access").select("member_id").eq("email", TEST_USER.email).single();
  const { data: mate } = await db.from("work_items").insert({ kind: "member", title: "E2E Update Author", data: {} }).select("id").single();
  const { data: rows } = await db.from("work_events").insert([
    { item_id: PROJECT, type: "update", actor: "E2E Tester", actor_id: me.member_id, body: "E2E my own update" },
    { item_id: PROJECT, type: "update", actor: "E2E Update Author", actor_id: mate.id, body: "E2E teammate update" },
  ]).select("id,body");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1210, height: 916 } });
    await context.addCookies(await testUserCookies());
    const page = await context.newPage();
    const card = (text) => page.locator("article", { hasText: text });
    const remaining = async () => (await db.from("work_events").select("id").in("id", rows.map((r) => r.id))).data.map((r) => r.id);

    // A member: Delete on their own update only, on the team-wide Updates page.
    await page.goto(`${baseUrl}/work/updates`);
    await card("E2E teammate update").waitFor();
    assert.equal(await card("E2E teammate update").getByRole("button", { name: "Delete" }).count(), 0);
    await card("E2E my own update").getByRole("button", { name: "Delete" }).click();
    await card("E2E my own update").getByRole("button", { name: "Delete" }).click(); // confirm
    await card("E2E my own update").waitFor({ state: "detached" });
    assert.deepEqual(await remaining(), [rows.find((r) => r.body === "E2E teammate update").id]);

    // An admin: Delete on anyone's update.
    await db.from("work_access").update({ role: "admin" }).eq("email", TEST_USER.email);
    await page.reload();
    await card("E2E teammate update").getByRole("button", { name: "Delete" }).click();
    await card("E2E teammate update").getByRole("button", { name: "Delete" }).click(); // confirm
    await card("E2E teammate update").waitFor({ state: "detached" });
    assert.deepEqual(await remaining(), []);
  } finally {
    await browser.close();
    await db.from("work_access").update({ role: "member" }).eq("email", TEST_USER.email);
    await db.from("work_events").delete().in("id", rows.map((r) => r.id));
    await db.from("work_items").delete().eq("id", mate.id);
  }
});
