// End-to-end: the tutorials. Opens Tutorials, starts each one and steps through
// it to the end with Next, checking each card says what lib/tours.ts says. Every
// tutorial is recorded as a video (.verify/e2e/videos/), paced so a person can
// follow it. These only click Start / Next / End, so no data changes; run.mjs
// runs this file before app.test.mjs, whose last test does change data.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { chromium } from "playwright";
import { e2eEnv, testUserCookies } from "./helpers.mjs";

const TIMEOUT = 30_000;
const SIZE = { width: 1280, height: 800 };
const VIDEO_DIR = path.resolve(import.meta.dirname, "..", ".verify", "e2e", "videos");
// a pause long enough to read the card; set TUTORIAL_PACE=0 for a quick run
const PACE = Number(process.env.TUTORIAL_PACE ?? 1);

function loadTours() {
  const file = path.resolve(import.meta.dirname, "..", "lib", "tours.ts");
  const mod = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: () => ({}) });
  return mod.exports;
}
const { TOURS } = loadTours();

let browser;
let base;

before(async () => {
  base = e2eEnv().baseUrl;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  fs.mkdirSync(VIDEO_DIR, { recursive: true });
});

after(async () => {
  await browser?.close();
});

const pause = (ms) => new Promise((r) => setTimeout(r, ms * PACE));
/** Long enough to read the card: a second and a half plus a bit per word. */
const readTime = (text) => Math.min(7000, 1500 + text.split(/\s+/).length * 110);

async function openLearn({ video } = {}) {
  const context = await browser.newContext({
    viewport: SIZE,
    ...(video ? { recordVideo: { dir: VIDEO_DIR, size: SIZE } } : {}),
  });
  await context.addCookies(await testUserCookies());
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  await page.goto(base + "/learn", { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { level: 1, name: "Tutorials" }).waitFor();
  return { page, context, errors };
}

for (const [index, tour] of TOURS.entries()) {
  test(`tutorial: ${tour.title} (${tour.steps.length} steps)`, async () => {
    const { page, context, errors } = await openLearn({ video: true });
    const video = page.video();
    try {
      await pause(1500);
      await page.getByRole("button", { name: `Start: ${tour.title}`, exact: true }).click();

      for (const [i, step] of tour.steps.entries()) {
        const card = page.getByRole("dialog", { name: step.title, exact: true });
        await card.waitFor();
        await card.getByText(`${tour.title} · ${i + 1} of ${tour.steps.length}`, { exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, step.path, `${tour.id} step ${i + 1} is on ${step.path}`);
        await pause(readTime(step.body));
        const last = i === tour.steps.length - 1;
        await card.getByRole("button", { name: last ? "Finish" : "Next", exact: true }).click();
      }

      // done: the card goes, a short note says so, and Tutorials shows it as done
      await page.getByText(`${tour.title} tutorial done.`).waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
      await pause(1500);
      await page.getByRole("link", { name: "More tutorials" }).click();
      await page.getByRole("heading", { level: 1, name: "Tutorials" }).waitFor();
      await page.getByRole("button", { name: `Take again: ${tour.title}`, exact: true }).waitFor();
      await pause(1500);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
      if (video) {
        const name = `${String(index + 1).padStart(2, "0")}-${tour.id}.webm`;
        try {
          fs.renameSync(await video.path(), path.join(VIDEO_DIR, name));
        } catch {
          // a failed test may leave no video; the assertion above is what matters
        }
      }
    }
  });
}

test("a tutorial can be ended part way, and picks up where it stopped", async () => {
  const tour = TOURS.find((t) => t.steps.length >= 3);
  const { page, context, errors } = await openLearn();
  try {
    await page.getByRole("button", { name: `Start: ${tour.title}`, exact: true }).click();
    await page.getByRole("dialog", { name: tour.steps[0].title, exact: true }).getByRole("button", { name: "Next" }).click();
    const second = page.getByRole("dialog", { name: tour.steps[1].title, exact: true });
    await second.waitFor();
    // the page under the card still works while a tutorial is open
    assert.equal(await page.locator(".tour-spotlight, .tour-dim").evaluate((el) => getComputedStyle(el).pointerEvents), "none");

    await second.getByRole("button", { name: "End tutorial" }).click();
    await second.waitFor({ state: "detached" });

    await page.goto(base + "/learn", { waitUntil: "domcontentloaded" });
    await page.getByText(`Stopped at step 2 of ${tour.steps.length}`).waitFor();
    await page.getByRole("button", { name: `Resume: ${tour.title}`, exact: true }).click();
    await page.getByRole("dialog", { name: tour.steps[1].title, exact: true }).waitFor();

    // Esc ends it too
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a long tutorial starts at any section, and old saved tutorials open in it", async () => {
  const tour = TOURS.find((t) => t.steps.some((s) => s.section));
  const { tourSections, resolveStep } = loadTours();
  const sections = tourSections(tour);
  const section = sections[2];
  const { page, context, errors } = await openLearn();
  try {
    // the contents on /learn: one button per section
    const toc = page.getByRole("navigation", { name: `${tour.title} sections` });
    for (const s of sections) await toc.getByRole("button", { name: `Start at ${s.title}: ${tour.title}`, exact: true }).waitFor();
    await toc.getByRole("button", { name: `Start at ${section.title}: ${tour.title}`, exact: true }).click();
    const card = page.getByRole("dialog", { name: tour.steps[section.step].title, exact: true });
    await card.waitFor();
    await card.getByText(`${tour.title} · ${section.step + 1} of ${tour.steps.length}`, { exact: true }).waitFor();
    await card.getByText(section.title, { exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, tour.steps[section.step].path);
    await card.getByRole("button", { name: "End tutorial" }).click();
    await card.waitFor({ state: "detached" });

    // a browser that had the old Board tutorial open at its second step
    const r = resolveStep("board", 1);
    await page.evaluate(() => localStorage.setItem("3256-tour-active", JSON.stringify({ id: "board", step: 1 })));
    await page.goto(base + "/learn", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    const resumed = page.getByRole("dialog", { name: tour.steps[r.step].title, exact: true });
    await resumed.waitFor();
    await resumed.getByText(`${tour.title} · ${r.step + 1} of ${tour.steps.length}`, { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
