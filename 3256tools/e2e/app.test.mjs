// End-to-end tests: a real browser, signed in as the local test user, on a local
// copy of the app and database. Run with `npm run test:e2e` (see e2e/README.md),
// which starts everything these tests need. Tests run in order; the last two
// change data (a priority set from the tracker's bulk bar while the part is
// still open, then Mark cut), and run.mjs resets the database before every run.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { e2eEnv, localDb, shotPath, testUserCookies, TEST_PART, TEST_PIECE_ID } from "./helpers.mjs";

const TIMEOUT = 30_000;
let browser;
let base;

before(async () => {
  base = e2eEnv().baseUrl;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
});

after(async () => {
  await browser?.close();
});

/** A fresh browser tab, signed in as the test user unless asked not to. */
async function open(path, { signedIn = true, width = 1280, height = 900 } = {}) {
  const mobile = width < 768;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, colorScheme: "light" });
  if (signedIn) await context.addCookies(await testUserCookies());
  if (path === "/binder") {
    // A standalone Next server does not serve this Vercel-hosted script.
    await context.route("**/_vercel/insights/script.js", (route) =>
      route.fulfill({ contentType: "application/javascript", body: "" }),
    );
  }
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  return { page, errors, close: () => context.close() };
}

async function expectH1(page, name) {
  await page.getByRole("heading", { level: 1, name }).first().waitFor();
}

async function expectNoErrorPage(page, path) {
  for (const text of ["Couldn't load data.", "Not found."]) {
    assert.equal(await page.getByText(text, { exact: true }).count(), 0, `${path} shows "${text}"`);
  }
}

test("signed out, a gated page sends you to sign in", async () => {
  const { page, errors, close } = await open("/tracker/plan", { signedIn: false });
  try {
    await page.getByRole("button", { name: "Sign in with Google" }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/login");
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("the test user can sign in and reach home", async () => {
  const { page, errors, close } = await open("/", { width: 320, height: 700 });
  try {
    await expectH1(page, "Team tools");
    const upNext = page.getByRole("region", { name: "Up next" });
    for (const name of [/E2E check roller clearance/, "E2E-01"]) {
      const link = upNext.getByRole("link", { name });
      await link.waitFor();
      const box = await link.boundingBox();
      assert.ok(box.y + box.height <= 700, `${name} is visible before scrolling`);
    }
    assert.equal(await page.getByRole("link", { name: "Tasks", exact: true }).getAttribute("href"), "/work/issues");
    assert.notEqual(new URL(page.url()).pathname, "/login", "the test user was sent to sign in");
    await page.screenshot({ path: shotPath("home"), fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// Every main page loads signed in: no sign-in redirect, no error page, a heading.
const PAGES = ["/battery", "/stock", "/tracker", "/tracker/board", "/tracker/plan", "/tracker/designs", "/tracker/bom", "/tracker/machines", "/pit", "/logs", "/work"];
for (const path of PAGES) {
  test(`signed in, ${path} loads`, async () => {
    const { page, errors, close } = await open(path);
    try {
      await page.getByRole("heading", { level: 1 }).first().waitFor();
      assert.notEqual(new URL(page.url()).pathname, "/login", `${path} sent the test user to sign in`);
      await expectNoErrorPage(page, path);
      await page.screenshot({ path: shotPath(`page${path.replaceAll("/", "-")}`), fullPage: true });
      assert.deepEqual(errors, [], `${path} threw in the browser`);
    } finally {
      await close();
    }
  });
}

test("Robot logs: Studio opens signed in with the team library, and old AdvantageScope links land there", async () => {
  const out = await open("/logs/studio", { signedIn: false });
  try {
    await out.page.getByRole("button", { name: "Sign in with Google" }).waitFor();
    assert.equal(new URL(out.page.url()).searchParams.get("next"), "/logs/studio");
  } finally {
    await out.close();
  }
  const { page, errors, close } = await open("/logs/advantagescope");
  try {
    await page.waitForURL(/\/studio\/index\.html$/);
    const team = page.getByRole("region", { name: "Team logs" });
    await team.waitFor();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Team logs"]')?.textContent?.includes("Loading…"));
    assert.equal(await team.getByRole("link", { name: "Sign in" }).count(), 0, "Studio could not read the library while signed in");
    await page.getByRole("heading", { name: "Open a robot log" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Robot logs" }).getAttribute("href"), "/logs");
    await page.screenshot({ path: shotPath("logs-studio"), fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("Laptop: Batteries and Tracker use the header navigation", async () => {
  for (const [route, active] of [["/battery", "Board"], ["/tracker", "Machining"]]) {
    const { page, close } = await open(route, { width: 1210, height: 916 });
    try {
      const nav = page.getByRole("banner").getByRole("navigation", { name: "Primary" });
      const current = nav.getByRole("link", { name: active, exact: true });
      await current.waitFor();
      assert.equal(await current.getAttribute("aria-current"), "page");
      if (route === "/tracker") {
        const apps = await page.getByRole("navigation", { name: "App", exact: true }).boundingBox();
        const tabs = await nav.boundingBox();
        const account = await page.getByRole("button", { name: "Account menu" }).boundingBox();
        assert.ok(tabs.y >= apps.y + apps.height, "Tracker tabs sit below the app switcher at 1210px");
        assert.ok(Math.abs(apps.y + apps.height / 2 - (account.y + account.height / 2)) < 2, "Account controls stay in the same row at 1210px");
        // A laptop sees the main columns, stock material, size and length included, like the team sheet;
        // "All columns" brings back the rest.
        const table = page.getByRole("region", { name: "Parts table" });
        await table.waitFor();
        await page.getByRole("link", { name: /spacer tube/i }).first().waitFor();
        const edit = table.getByRole("button", { name: "Edit E2E spacer tube", exact: true });
        assert.equal(await edit.innerText(), "Edit");
        await edit.click();
        const editor = page.getByRole("dialog", { name: "Edit part", exact: true });
        for (const field of ["Stock material / type", "Stock dimensions", "Length", /Cut from \(on the rack\)/]) {
          await editor.getByLabel(field).waitFor();
        }
        await page.keyboard.press("Escape");
        await editor.waitFor({ state: "hidden" });
        for (const name of ["Stock Material/Type", "Stock Dimensions", "Length"]) {
          await table.getByRole("columnheader", { name, exact: true }).waitFor();
        }
        assert.equal(await table.getByRole("columnheader", { name: "Notes", exact: true }).count(), 0);
        await page.getByText("Scroll sideways for more columns").waitFor();
        await page.getByRole("button", { name: "All columns", exact: true }).click();
        await table.getByRole("columnheader", { name: "Notes", exact: true }).waitFor();
        await table.press("ArrowRight");
        await page.waitForFunction(() => document.querySelector('[aria-label="Parts table"]')?.scrollLeft > 0);
      }
    } finally {
      await close();
    }
  }
});

test("Phone: account controls, battery search and competition mode fit on Batteries pages", async () => {
  const { page, errors, close } = await open("/battery/log", { width: 320, height: 720 });
  try {
    await expectH1(page, "What's happened");
    const app = page.getByRole("navigation", { name: "App", exact: true });
    await app.getByRole("link", { name: "Batteries" }).waitFor();
    const account = page.getByRole("button", { name: "Account menu" });
    const comp = page.getByRole("button", { name: "Competition mode", exact: true });
    const headerBox = await page.getByRole("banner").boundingBox();
    assert.ok(headerBox.height < 135, "Batteries fits in a two-row header at 320px");
    await account.click();
    await page.getByRole("link", { name: "Tutorials", exact: true }).waitFor();
    await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    for (const name of ["Switch to dark mode", "Switch to light mode"]) {
      const theme = page.getByRole("button", { name, exact: true });
      assert.equal(await theme.evaluate((button) => {
        const label = document.createRange();
        label.selectNode(button.lastChild);
        return label.getClientRects().length;
      }), 1, `${name} fits on one line at 320px`);
      await theme.click();
    }
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Tutorials", exact: true }).waitFor({ state: "hidden" });
    await comp.click();
    assert.equal(await comp.getAttribute("aria-pressed"), "true");

    await page.getByRole("button", { name: "Search batteries", exact: true }).click();
    const search = page.getByRole("textbox", { name: "Search batteries" });
    await search.fill("spare");
    await search.press("Enter");
    await page.waitForURL("**/battery?q=spare");
    await expectH1(page, "Which battery next?");
    assert.equal(await comp.getAttribute("aria-pressed"), "true");
    await page.screenshot({ path: shotPath("phone-battery-search") });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("Phone: Machining prioritizes parts, with filters, tools and bulk actions available", async () => {
  const { page, errors, close } = await open("/tracker", { width: 390, height: 844 });
  try {
    await expectH1(page, "Machining");
    await page.getByRole("button", { name: "Add part", exact: true }).click();
    const add = page.getByRole("dialog", { name: "Add part", exact: true });
    await add.waitFor();
    await page.keyboard.press("Escape");
    await add.waitFor({ state: "hidden" });
    await page.getByRole("textbox", { name: "Search the tracker" }).waitFor();
    const pick = page.getByRole("checkbox", { name: /Pick .*spacer tube/i });
    await pick.waitFor();
    assert.ok((await pick.boundingBox()).y < 844, "the part is in the first viewport");
    const edit = page.getByRole("button", { name: "Edit E2E spacer tube", exact: true });
    await edit.click();
    const editor = page.getByRole("dialog", { name: "Edit part", exact: true });
    await editor.getByLabel("Stock dimensions").waitFor();
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    const filters = page.getByRole("button", { name: "Filters", exact: true });
    await filters.click();
    await page.getByRole("combobox", { name: "Machine", exact: true }).waitFor();
    await filters.click();
    const tools = page.getByRole("button", { name: "Import & more", exact: true });
    await tools.click();
    await page.getByRole("button", { name: "Import from sheet" }).waitFor();
    await page.getByPlaceholder("+ Part name, or paste a list").waitFor();
    await tools.click();

    await pick.check();
    const bulk = page.getByRole("region", { name: "Change the picked parts" });
    const actions = bulk.getByRole("button", { name: "Actions", exact: true });
    await actions.waitFor();
    assert.ok((await bulk.boundingBox()).height < 80, "the closed bulk bar fits on one row");
    await actions.click();
    for (const label of ["Status", "Priority", "Subsystem", "Bot", "Machine", "Fab DRI"]) {
      await bulk.getByRole("combobox", { name: `Set ${label} on the picked parts` }).waitFor();
    }
    await bulk.getByRole("button", { name: "Delete…" }).waitFor();
    await bulk.getByRole("button", { name: "Clear", exact: true }).click();
    await bulk.waitFor({ state: "hidden" });
    await page.screenshot({ path: shotPath("phone-machining") });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("Phone: Work keeps task creation, search and view settings accessible at 320px", async () => {
  const { page, errors, close } = await open("/work/issues", { width: 320, height: 720 });
  try {
    await expectH1(page, "Tasks");
    await page.getByRole("button", { name: /More task pages/ }).click();
    await page.getByRole("button", { name: "Archive & trash", exact: true }).waitFor();
    await page.keyboard.press("Escape");

    const create = page.getByRole("button", { name: "New task", exact: true });
    await create.click();
    const composer = page.getByRole("dialog", { name: "New task", exact: true });
    await composer.getByRole("textbox", { name: "Title", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await composer.waitFor({ state: "hidden" });
    assert.ok(await create.evaluate((button) => button === document.activeElement));

    const search = page.getByRole("textbox", { name: "Search tasks", exact: true });
    await search.click();
    assert.ok(await search.evaluate((input) => input === document.activeElement));
    const view = page.getByRole("button", { name: "View options", exact: true });
    await view.click();
    await page.getByRole("button", { name: /Sort by:/ }).waitFor();
    await page.getByRole("button", { name: /Group by:/ }).waitFor();
    await page.getByRole("button", { name: "Board layout" }).click();
    assert.equal(await page.getByRole("button", { name: "Board layout" }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "List layout" }).click();
    await view.click();
    await page.screenshot({ path: shotPath("phone-work-tasks") });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("Phone: the public binder theme button and anchor targets clear the sticky nav", async () => {
  const { page, errors, close } = await open("/binder", { signedIn: false, width: 320, height: 720 });
  try {
    const nav = page.getByRole("navigation", { name: "Binder sections" });
    const theme = nav.getByRole("button", { name: "Switch to dark mode" });
    await theme.waitFor();
    const themeBox = await theme.boundingBox();
    assert.ok(themeBox.x + themeBox.width <= 320, "the theme button fits within the viewport");
    await nav.getByRole("link", { name: "Mechanical", exact: true }).waitFor();
    await theme.click();
    await nav.getByRole("button", { name: "Switch to light mode" }).waitFor();
    await nav.getByRole("link", { name: "Software", exact: true }).click();
    await page.waitForURL("**/binder#software");
    const heading = page.getByRole("heading", { name: "Software", exact: true });
    const [navBox, headingBox] = await Promise.all([nav.boundingBox(), heading.boundingBox()]);
    assert.ok(headingBox.y >= navBox.y + navBox.height, "the sticky header does not cover Software");
    await page.screenshot({ path: shotPath("phone-binder-software") });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("Work: keyboard shortcuts jump between pages and drive search", async () => {
  const { page, errors, close } = await open("/work/home");
  await page.locator('nav[aria-label="Work navigation"]').waitFor();
  // Wait for Work to handle an interaction before sending keys to its window listener.
  await page.getByRole("button", { name: /^Search anything/ }).click();
  const command = page.getByRole("dialog", { name: "Search & commands" });
  await command.waitFor();
  await page.keyboard.press("Escape");
  await command.waitFor({ state: "hidden" });
  // G then P goes to Projects, G then T to Tasks.
  await page.keyboard.press("g");
  await page.keyboard.press("p");
  await page.waitForURL("**/work/projects");
  await expectH1(page, "Projects");
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await page.waitForURL("**/work/issues");
  // Search opens empty, arrows move the highlight, and Enter opens what's highlighted.
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search workspace").fill("Projects");
  await page.locator(".work-command-results > button[data-active]", { hasText: "Go to Projects" }).waitFor();
  await page.keyboard.press("Enter");
  await page.waitForURL("**/work/projects");
  await page.screenshot({ path: shotPath("work-keyboard") });
  assert.deepEqual(errors, []);
  await close();
});

test("the board shows the In Progress part", async () => {
  const { page, errors, close } = await open("/tracker/board");
  try {
    await expectH1(page, "Board");
    await page.getByText(TEST_PART.name).first().waitFor();
    await page.screenshot({ path: shotPath("board"), fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("Tracker: pick a part with its box and set its priority from the bar", async () => {
  const db = localDb();
  // before Mark cut: the tracker shows open parts by default, and Finished isn't open
  const { page, errors, close } = await open("/tracker");
  try {
    await page.getByRole("heading", { level: 1 }).first().waitFor();
    // the box on the part's row (the phone card has one too, hidden at this width)
    await page.getByRole("checkbox", { name: `Pick ${TEST_PART.name}` }).filter({ visible: true }).first().check();
    const bar = page.getByRole("region", { name: "Change the picked parts" });
    await bar.getByText("1 part picked").waitFor();
    await page.screenshot({ path: shotPath("tracker-picked"), fullPage: true });

    await bar.getByRole("combobox", { name: "Set Priority on the picked parts" }).selectOption("2");
    await bar.getByRole("status").getByText("Changed 1 part").waitFor();

    let priority;
    const deadline = Date.now() + TIMEOUT;
    while (Date.now() < deadline) {
      const { data, error } = await db.from("fab_parts").select("priority").eq("id", TEST_PART.id).single();
      if (error) throw error;
      priority = data.priority;
      if (priority === 2) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.equal(priority, 2, "the picked part got priority #2");
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("Cut plan: an In Progress part is laid out, and Mark cut moves it to Finished", async () => {
  const db = localDb();
  const { page, errors, close } = await open("/tracker/plan");
  try {
    await expectH1(page, "Cut plan");
    // the In Progress part is laid out on a stick (its name also sits in hidden
    // lists like the spares picker, so look inside the layout), with its status chip
    const cuts = page.getByLabel(/cut layout$/).first().getByText(TEST_PART.name);
    await cuts.first().waitFor();
    assert.equal(await cuts.count(), 2, "both copies of the part are laid out on the stick");
    await page.getByRole("button", { name: /^In progress/ }).first().waitFor();
    await page.screenshot({ path: shotPath("plan-before"), fullPage: true });

    // "Mark cut" on its stick, then confirm
    await page.getByRole("button", { name: "Mark cut", exact: true }).first().click();
    await page.getByRole("group").getByRole("button", { name: "Mark cut", exact: true }).click();

    // both copies count as cut and the part moves to Finished
    let part;
    const deadline = Date.now() + TIMEOUT;
    while (Date.now() < deadline) {
      const { data, error } = await db.from("fab_parts").select("status, cut_qty").eq("id", TEST_PART.id).single();
      if (error) throw error;
      part = data;
      if (part.status !== "in_progress") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.deepEqual(part, { status: "finished", cut_qty: 2 });

    // the stock came off the rack: 2 x 200 mm plus a 1/8" kerf per cut
    const { data: piece, error } = await db.from("fab_pieces").select("length_mm, status").eq("id", TEST_PIECE_ID).single();
    if (error) throw error;
    assert.equal(piece.status, "stock");
    assert.ok(Math.abs(Number(piece.length_mm) - (1000 - 2 * 200 - 2 * 3.175)) < 0.01, `stick is ${piece.length_mm} mm`);

    // and it's off the plan
    await page.reload({ waitUntil: "domcontentloaded" });
    await expectH1(page, "Cut plan");
    await page.getByText(/Nothing is waiting on stock/).waitFor();
    await page.screenshot({ path: shotPath("plan-after"), fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
