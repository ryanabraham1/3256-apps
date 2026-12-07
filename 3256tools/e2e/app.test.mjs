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
async function open(path, { signedIn = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (signedIn) await context.addCookies(await testUserCookies());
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
  const { page, errors, close } = await open("/");
  try {
    await expectH1(page, "Team tools");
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

test("Work: keyboard shortcuts jump between pages and drive search", async () => {
  const { page, errors, close } = await open("/work/home");
  await page.locator('nav[aria-label="Work navigation"]').waitFor();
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
    await page.getByRole("button", { name: /^In Progress/ }).first().waitFor();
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
