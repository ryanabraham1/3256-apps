// A recorded walkthrough of multi-select on the tracker and the BOM, for people
// to watch rather than a check: it runs with `npm run test:e2e -- --demos` and
// saves a video to .verify/e2e-videos/ (uploaded by CI as `multi-select-video`).
// It still fails if a step doesn't do what it shows, so it doubles as a test.
// It also writes multi-select.chapters.json, the time each part starts in the video, which CI
// uses to cut one short GIF per part for the PR comment.
// Its parts are added here, on the local database run.mjs has just reset.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { e2eEnv, localDb, testUserCookies } from "../helpers.mjs";

const TIMEOUT = 30_000;
const VIDEO_DIR = path.resolve(".verify/e2e-videos");
const id = (n) => `e2e00000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const MADE = [
  { id: id(1), name: "E2E bracket A", kind: "plate" },
  { id: id(2), name: "E2E bracket B", kind: "plate" },
  { id: id(3), name: "E2E bracket C", kind: "plate" },
  { id: id(4), name: "E2E gusset", kind: "plate" },
  { id: id(5), name: "E2E bearing block", kind: "machined" },
].map((p) => ({ ...p, status: "not_started", quantity: 1, bot: "E2E bot" }));
const COTS = ["E2E bearing 1/2in", "E2E bolt pack", "E2E belt 60T", "E2E pulley 24T", "E2E shaft collar"].map((name, i) => ({
  id: id(20 + i),
  name,
  kind: "cots",
  // One insert takes the union of both lists' columns and sends null for any a row leaves
  // out, so every row names the same columns (status is the table's default here).
  status: "not_started",
  quantity: 2,
  bot: "E2E bot",
}));

let browser;
let base;

before(async () => {
  base = e2eEnv().baseUrl;
  const { error } = await localDb().from("fab_parts").insert([...MADE, ...COTS]);
  if (error) throw error;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
});

after(async () => {
  await browser?.close();
});

/** A pointer dot that follows the mouse, since a recording doesn't show the real one, and a caption bar. */
const OVERLAY = () => {
  const add = () => {
    if (document.getElementById("demo-dot")) return;
    const dot = document.createElement("div");
    dot.id = "demo-dot";
    dot.style.cssText =
      "position:fixed;z-index:2147483647;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(255,80,40,.55);border:2px solid #fff;pointer-events:none;left:-40px;top:-40px;transition:transform .1s";
    const cap = document.createElement("div");
    cap.id = "demo-caption";
    cap.style.cssText =
      "position:fixed;z-index:2147483646;left:50%;top:12px;transform:translateX(-50%);max-width:90vw;padding:8px 16px;border-radius:8px;background:rgba(20,20,30,.85);color:#fff;font:600 16px system-ui,sans-serif;pointer-events:none;display:none";
    document.body.append(dot, cap);
    addEventListener("mousemove", (e) => {
      dot.style.left = `${e.clientX}px`;
      dot.style.top = `${e.clientY}px`;
    }, true);
    addEventListener("mousedown", () => (dot.style.transform = "scale(.6)"), true);
    addEventListener("mouseup", () => (dot.style.transform = ""), true);
  };
  if (document.body) add();
  else addEventListener("DOMContentLoaded", add);
};

const beat = (ms = 900) => new Promise((r) => setTimeout(r, ms));

async function caption(page, text) {
  await page.evaluate((t) => {
    const c = document.getElementById("demo-caption");
    if (c) {
      c.textContent = t;
      c.style.display = t ? "block" : "none";
    }
  }, text);
  await beat(1400);
}

/** Clicks with the pointer moving there first, so the dot travels on screen. */
async function click(page, locator, opts = {}) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
  await beat(300);
  await locator.click(opts);
  await beat();
}

const pickBox = (page, name) => page.getByRole("checkbox", { name: `Pick ${name}`, exact: true }).filter({ visible: true }).first();

test("multi-select walkthrough on the tracker and the BOM", async () => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 800 } },
  });
  await context.addCookies(await testUserCookies());
  await context.addInitScript(OVERLAY);
  const page = await context.newPage();
  // the recording starts with the page, so times from here are times in the video
  const t0 = Date.now();
  const chapters = [];
  const chapter = (slug, title) => chapters.push({ slug, title, start: (Date.now() - t0) / 1000 });
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  const db = localDb();
  const video = page.video();
  try {
    // ---- the tracker
    await page.goto(base + "/tracker", { waitUntil: "domcontentloaded" });
    await pickBox(page, "E2E bracket A").waitFor();
    chapter("1-pick", "Tick a box to pick a part, shift-click to pick a run");
    await caption(page, "Tracker: tick a part's box to pick it");
    await click(page, pickBox(page, "E2E bracket A"));
    const bar = page.getByRole("region", { name: "Change the picked parts" });
    await bar.getByText("1 part picked").waitFor();

    await caption(page, "Shift-click another box to pick every part in between");
    await click(page, pickBox(page, "E2E gusset"), { modifiers: ["Shift"] });
    // the rows sort by name, so B and C sit between them
    for (const name of ["E2E bracket B", "E2E bracket C"]) assert.ok(await pickBox(page, name).isChecked(), `shift-click picked ${name}`);
    await bar.getByText(/^\d+ parts picked/).waitFor();
    const picked = Number((await bar.getByText(/^\d+ parts picked/).textContent()).match(/\d+/)[0]);
    assert.ok(picked >= 4, `shift-click picked ${picked} parts`);

    chapter("2-bulk-edit", "Set priority and status for every picked part at once");
    await caption(page, `Set the priority of all ${picked} at once`);
    await bar.getByRole("combobox", { name: "Set Priority on the picked parts" }).selectOption({ label: "#1" });
    await bar.getByRole("status").getByText(`Changed ${picked} parts`).waitFor();
    await beat(1500);

    await caption(page, "Or their status: each one goes through the same save as a single change");
    await bar.getByRole("combobox", { name: "Set Status on the picked parts" }).selectOption({ label: "Done with CAM" });
    await bar.getByRole("status").getByText(`Changed ${picked} parts`).waitFor();
    await beat(1500);

    chapter("3-stock-prompt", "A status that takes stock asks first");
    await caption(page, "A status that takes stock off the rack asks first");
    await bar.getByRole("combobox", { name: "Set Status on the picked parts" }).selectOption({ label: "Finished" });
    const ask = bar.getByRole("alert");
    await ask.getByText(/takes the uncut stock/).waitFor();
    await beat(2500);
    await click(page, ask.getByRole("button", { name: "cancel" }));
    await ask.waitFor({ state: "hidden" });

    chapter("4-pick-all-delete", "Pick every part shown, and delete with a confirmation");
    await caption(page, "The header box picks every part shown");
    await click(page, page.getByRole("checkbox", { name: "Pick every part shown" }).filter({ visible: true }).first());
    await bar.getByText(/^\d+ parts picked/).waitFor();
    await beat(1500);
    await click(page, bar.getByRole("button", { name: "clear" }));
    await bar.waitFor({ state: "hidden" });

    await caption(page, "Delete shows what will go and asks first");
    await click(page, pickBox(page, "E2E bracket B"));
    await click(page, pickBox(page, "E2E bearing block"));
    await bar.getByText("2 parts picked").waitFor();
    await click(page, bar.getByRole("button", { name: "Delete…" }));
    const sheet = page.getByRole("dialog", { name: "Delete 2 parts?" });
    await sheet.waitFor();
    await beat(2500);
    await click(page, sheet.getByRole("button", { name: "Delete 2 parts" }));
    await sheet.waitFor({ state: "hidden" });
    await pickBox(page, "E2E bracket B").waitFor({ state: "detached" });
    await beat(1500);

    // ---- the BOM
    chapter("5-bom", "The BOM: shift-click a run of lines, and delete asks first");
    await page.goto(base + "/tracker/bom", { waitUntil: "domcontentloaded" });
    await pickBox(page, "E2E belt 60T").waitFor();
    await caption(page, "BOM: the same boxes, and shift-click picks a run of lines");
    await click(page, pickBox(page, "E2E bearing 1/2in"));
    await click(page, pickBox(page, "E2E shaft collar"), { modifiers: ["Shift"] });
    const lines = page.getByText(/^\d+ picked$/);
    await lines.waitFor();
    const n = Number((await lines.textContent()).match(/\d+/)[0]);
    assert.equal(n, COTS.length, "shift-click from the first line to the last picks them all");
    await beat(2000);
    await caption(page, "Delete asks first here too");
    await click(page, page.getByRole("button", { name: "Delete…" }));
    const bomSheet = page.getByRole("dialog", { name: /^Delete \d+ lines\?$/ });
    await bomSheet.waitFor();
    await beat(2500);
    await click(page, bomSheet.getByRole("button", { name: "Cancel" }));
    await caption(page, "");
    await beat(1000);
    const end = (Date.now() - t0) / 1000;

    // what the clicks saved
    const { data, error } = await db.from("fab_parts").select("id, status, priority").in("id", MADE.map((p) => p.id));
    if (error) throw error;
    const left = new Map(data.map((p) => [p.id, p]));
    assert.ok(!left.has(id(2)) && !left.has(id(5)), "the two deleted parts are gone");
    assert.deepEqual({ status: left.get(id(1)).status, priority: left.get(id(1)).priority }, { status: "have_cam", priority: 1 });
    assert.deepEqual(errors, []);

    chapters.forEach((c, i) => (c.end = chapters[i + 1]?.start ?? end));
    fs.writeFileSync(path.join(VIDEO_DIR, "multi-select.chapters.json"), JSON.stringify({ video: "multi-select.webm", chapters }, null, 2));
  } finally {
    await context.close(); // writes the video
    const file = await video?.path().catch(() => null);
    if (file && fs.existsSync(file)) fs.renameSync(file, path.join(VIDEO_DIR, "multi-select.webm"));
  }
});
