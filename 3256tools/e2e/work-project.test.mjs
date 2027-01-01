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

test("Work: a half-finished edit saves nothing, and a teammate's edit isn't undone", async () => {
  const { baseUrl } = e2eEnv();
  const TASK = "e2e00000-0000-4000-8000-0000000000a3";
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1210, height: 916 } });
    await context.addCookies(await testUserCookies());
    const page = await context.newPage();
    // Saves are answered here, so nothing is stored; `refuse` turns the next one down, which makes Work re-read.
    const saves = [];
    let refuse = null;
    await page.route("**/api/work/save", async (route) => {
      const waiting = refuse;
      refuse = null;
      if (waiting) {
        await waiting;
        return route.fulfill({ json: { ok: false, error: "E2E refused" } });
      }
      saves.push(...route.request().postDataJSON().changes.map((c) => c.data));
      return route.fulfill({ json: { ok: true, items: [] } });
    });
    await page.goto(`${baseUrl}/work/issues/${TASK}`);
    const heading = page.getByRole("heading", { name: "E2E check roller clearance" });
    await heading.waitFor();
    const task = (await (await context.request.get(`${baseUrl}/api/work/snapshot`)).json()).items.find((i) => i.id === TASK);

    // A year is only saved once it's all there, and never as the year 26.
    const due = page.getByLabel("Due date", { exact: true }).and(page.locator("input"));
    await due.click({ position: { x: 14, y: 14 } });
    await page.keyboard.type("01042");
    await page.waitForTimeout(1000);
    assert.deepEqual(saves, []);
    await page.keyboard.type("027");
    await page.waitForTimeout(1000);
    assert.deepEqual(saves.splice(0), [{ due: "2027-01-04" }]);

    // Picking the project the task is already in changes nothing (it used to clear the milestone).
    await page.getByRole("button", { name: "Project: E2E intake project" }).click();
    await page.getByRole("dialog", { name: "Choose project" }).getByRole("button", { name: "E2E intake project" }).click();
    await page.waitForTimeout(300);
    assert.deepEqual(saves, []);

    // A teammate's description arrives while the editor is open; leaving it untouched keeps theirs.
    let release;
    refuse = new Promise((resolve) => (release = resolve));
    await page.getByRole("button", { name: /^Priority:/ }).click();
    await page.getByRole("dialog", { name: "Choose priority" }).getByRole("button", { name: "Urgent" }).click();
    await page.route("**/api/work/snapshot*", async (route) => {
      const body = await (await route.fetch()).json();
      const theirs = { ...task, revision: task.revision + 1, data: { ...task.data, description: "From a teammate" } };
      return route.fulfill({ json: { ...body, items: [...body.items.filter((i) => i.id !== TASK), theirs] } });
    });
    await page.getByRole("button", { name: "Edit description" }).click();
    const read = page.waitForResponse("**/api/work/snapshot*");
    release();
    await (await read).finished();
    await page.waitForTimeout(300);
    await heading.click();
    await page.getByRole("textbox", { name: "Title" }).press("Escape");
    await page.getByText("From a teammate").waitFor();
    assert.deepEqual(saves, []);

    // A saved view keeps the filters it was made from.
    await page.goto(`${baseUrl}/work/issues`);
    await page.locator(".work-inline-search").fill("roller");
    await page.getByRole("button", { name: "Saved views", exact: true }).click();
    await page.getByRole("button", { name: "New view" }).first().click();
    const form = page.getByRole("form", { name: "Save a view" });
    await form.getByRole("textbox").fill("E2E rollers");
    await form.getByRole("button", { name: "Save view" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(saves.length, 1);
    assert.equal(saves[0].filter.query, "roller");
  } finally {
    await browser.close();
  }
});

test("Work board: dragging a card reorders it, changes its status, and Esc cancels", async () => {
  const { baseUrl } = e2eEnv();
  const db = localDb();
  const { data: rows } = await db.from("work_items").insert([
    { kind: "issue", title: "E2E drag first", data: { status: "In review", priority: 1 } },
    { kind: "issue", title: "E2E drag second", data: { status: "In review", priority: 2 } },
  ]).select("id,title");
  const id = rows.find((r) => r.title === "E2E drag first").id;
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 916 } });
    await context.addCookies(await testUserCookies());
    const page = await context.newPage();
    // Saves are real here. `next start -H 127.0.0.1` calls itself localhost, so the route's same-origin check needs that name.
    await page.route("**/api/work/save", async (route) => {
      const response = await route.fetch({ headers: { ...route.request().headers(), origin: baseUrl.replace("127.0.0.1", "localhost") } });
      return route.fulfill({ response });
    });
    const column = (name) => page.locator("section", { has: page.getByRole("heading", { name, exact: true }) });
    const card = (title) => page.getByRole("button", { name: new RegExp(title) });
    const titles = async () => (await column("In review").getByRole("heading", { name: /^E2E drag/ }).allTextContents()).map((t) => t.replace("E2E drag ", ""));
    const openBoard = async () => {
      await page.goto(`${baseUrl}/work/issues`);
      await page.getByRole("button", { name: "Board layout" }).click();
      await card("E2E drag first").waitFor();
    };
    /** Picks the first card up and holds it over a point. */
    const dragTo = async (x, y) => {
      const from = await card("E2E drag first").boundingBox();
      await page.mouse.move(from.x + 40, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 12 });
    };
    const drop = async () => {
      const saved = page.waitForResponse("**/api/work/save");
      await page.mouse.up();
      const reply = await (await saved).json();
      assert.equal(reply.ok, true, reply.error);
    };

    await openBoard();
    assert.deepEqual(await titles(), ["first", "second"]);
    const second = await card("E2E drag second").boundingBox();
    await dragTo(second.x + 40, second.y + second.height - 4);
    await page.screenshot({ path: shotPath("work-board-dragging") });
    await drop();
    await openBoard();
    assert.deepEqual(await titles(), ["second", "first"], "the new order is still there after a reload");

    const done = await column("Done").boundingBox();
    await dragTo(done.x + 40, done.y + 80);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(await titles(), ["second", "first"]);

    await dragTo(done.x + 40, done.y + 80);
    await drop();
    await column("Done").getByRole("heading", { name: "E2E drag first" }).waitFor();
    assert.equal((await db.from("work_items").select("data").eq("id", id).single()).data.data.status, "Done");
    assert.equal(new URL(page.url()).pathname, "/work/issues", "dropping a card doesn't open it");
  } finally {
    await browser.close();
    await db.from("work_items").delete().in("id", rows.map((r) => r.id));
  }
});
