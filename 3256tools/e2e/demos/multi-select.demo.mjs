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

// ---- how the recording looks ----------------------------------------------------------
// The recording shows only the page, so this draws what a viewer needs on top of it: a
// pointer (the real one isn't recorded) that ripples on click, a ring around what's about to
// be clicked, a caption card with the step it's on, and a title card at each end.

const ACCENT = "#5b3fd6";
const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
const STEPS = 5;

/** Runs in every page before its own scripts (context.addInitScript). */
const OVERLAY = ({ accent, font }) => {
  const css = `
    #demo-root { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; font-family: ${font}; }
    #demo-cursor { position: fixed; left: -60px; top: -60px; width: 26px; height: 26px; z-index: 2147483647;
      pointer-events: none; transition: transform .12s ease; transform-origin: 3px 3px;
      filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); }
    #demo-cursor.down { transform: scale(.82); }
    html:has(#demo-slate.show) #demo-cursor { opacity: 0; }
    .demo-ripple { position: fixed; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%;
      border: 3px solid ${accent}; background: ${accent}33; pointer-events: none; z-index: 2147483646;
      animation: demo-ripple .55s ease-out forwards; }
    @keyframes demo-ripple { from { transform: scale(.3); opacity: 1 } to { transform: scale(1.5); opacity: 0 } }
    #demo-ring { position: fixed; border-radius: 10px; pointer-events: none; opacity: 0;
      box-shadow: 0 0 0 3px ${accent}, 0 0 0 9px ${accent}30; transition: opacity .25s ease, left .3s ease, top .3s ease, width .3s ease, height .3s ease; }
    #demo-card { position: fixed; left: 20px; bottom: 20px; width: min(500px, calc(100vw - 40px)); box-sizing: border-box;
      padding: 14px 18px 16px; border-radius: 16px; color: #fff;
      background: rgba(18, 16, 32, .9); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
      box-shadow: 0 12px 40px rgba(10, 6, 40, .35), inset 0 0 0 1px rgba(255,255,255,.08);
      opacity: 0; transform: translateY(12px); transition: opacity .35s ease, transform .35s ease, bottom .3s ease; }
    #demo-card.show { opacity: 1; transform: none; }
    #demo-card .head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
    #demo-card .step { flex: none; font: 700 11px/1 ${font}; letter-spacing: .08em; text-transform: uppercase;
      padding: 5px 8px; border-radius: 999px; background: ${accent}; }
    #demo-card .title { font: 500 13px/1.3 ${font}; color: rgba(255,255,255,.65); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    #demo-card .text { font: 600 18px/1.35 ${font}; letter-spacing: -.01em; transition: opacity .2s ease; }
    #demo-card .bar { display: flex; gap: 4px; margin-top: 12px; }
    #demo-card .bar i { flex: 1; height: 3px; border-radius: 2px; background: rgba(255,255,255,.18); }
    #demo-card .bar i.on { background: ${accent}; }
    #demo-card .bar i.now { background: #fff; }
    #demo-slate { position: fixed; inset: 0; display: grid; place-items: center; text-align: center; color: #fff;
      background: radial-gradient(1200px 700px at 30% 20%, ${accent}, #1b1340 70%); opacity: 0; transition: opacity .5s ease; }
    #demo-slate.show { opacity: 1; }
    #demo-slate .eyebrow { font: 700 13px/1 ${font}; letter-spacing: .16em; text-transform: uppercase; opacity: .7; }
    #demo-slate h1 { margin: 16px 0 12px; font: 800 56px/1.05 ${font}; letter-spacing: -.03em; }
    #demo-slate p { margin: 0 auto; max-width: 620px; font: 500 20px/1.45 ${font}; opacity: .85; }
    #demo-slate ul { margin: 22px auto 0; padding: 0; list-style: none; text-align: left; display: inline-grid; gap: 10px;
      font: 500 18px/1.35 ${font}; }
    #demo-slate li::before { content: "✓"; display: inline-grid; place-items: center; width: 22px; height: 22px; margin-right: 12px;
      border-radius: 50%; background: rgba(255,255,255,.18); font-size: 13px; }
  `;
  const cursorSvg = `<svg viewBox="0 0 26 26" width="26" height="26"><path d="M3 2.5 L3 21 L8.2 16.4 L11.6 24 L15 22.5 L11.7 15.1 L18.6 15.1 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  const add = () => {
    if (document.getElementById("demo-root")) return;
    const style = document.createElement("style");
    style.textContent = css;
    const root = document.createElement("div");
    root.id = "demo-root";
    root.innerHTML = `<div id="demo-ring"></div><div id="demo-card"><div class="head"><span class="step"></span><span class="title"></span></div><div class="text"></div><div class="bar"></div></div><div id="demo-slate"></div>`;
    const cursor = document.createElement("div");
    cursor.id = "demo-cursor";
    cursor.innerHTML = cursorSvg;
    document.documentElement.append(style, root, cursor);
    // carry the pointer over from the last page, so it doesn't jump in from a corner
    const last = window.name.match(/^demo:(\d+),(\d+)$/);
    if (last) Object.assign(cursor.style, { left: `${last[1]}px`, top: `${last[2]}px` });
    addEventListener("mousemove", (e) => {
      cursor.style.left = `${e.clientX}px`;
      cursor.style.top = `${e.clientY}px`;
      window.name = `demo:${Math.round(e.clientX)},${Math.round(e.clientY)}`;
    }, true);
    addEventListener("mousedown", (e) => {
      cursor.classList.add("down");
      const r = document.createElement("div");
      r.className = "demo-ripple";
      Object.assign(r.style, { left: `${e.clientX}px`, top: `${e.clientY}px` });
      document.documentElement.append(r);
      setTimeout(() => r.remove(), 600);
    }, true);
    addEventListener("mouseup", () => cursor.classList.remove("down"), true);
    // keep the caption card above the bar of picked parts and any sheet along the bottom
    const card = root.querySelector("#demo-card");
    const lift = () => {
      let bottom = 20;
      for (const el of document.querySelectorAll('[role="region"][aria-label="Change the picked parts"], [role="dialog"]')) {
        const r = el.getBoundingClientRect();
        if (r.height && r.bottom > innerHeight - 40 && r.left < 540) bottom = Math.max(bottom, innerHeight - r.top + 14);
      }
      card.style.bottom = `${bottom}px`;
      requestAnimationFrame(lift);
    };
    lift();
  };
  if (document.documentElement) add();
  else addEventListener("DOMContentLoaded", add);
};

const beat = (ms = 900) => new Promise((r) => setTimeout(r, ms));

/** The caption card: which step it's on, that step's title, and what's happening now ("" hides it). */
async function caption(page, text, step) {
  await page.evaluate(({ text, step, steps }) => {
    const card = document.getElementById("demo-card");
    if (!card) return;
    if (!text) return card.classList.remove("show");
    card.querySelector(".step").textContent = `Step ${step.n} of ${steps}`;
    card.querySelector(".title").textContent = step.title;
    card.querySelector(".bar").innerHTML = Array.from({ length: steps }, (_, i) =>
      `<i class="${i + 1 < step.n ? "on" : i + 1 === step.n ? "now" : ""}"></i>`).join("");
    const t = card.querySelector(".text");
    if (card.classList.contains("show") && t.textContent !== text) {
      t.style.opacity = "0";
      setTimeout(() => ((t.textContent = text), (t.style.opacity = "1")), 200);
    } else t.textContent = text;
    card.classList.add("show");
  }, { text, step, steps: STEPS });
  await beat(text ? 1600 : 400);
}

/** A full-screen title card over the page. */
async function slate(page, { eyebrow, title, text, points = [] }, hold = 2800) {
  await page.evaluate(({ eyebrow, title, text, points }) => {
    const s = document.getElementById("demo-slate");
    const esc = (v) => v.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    s.innerHTML = `<div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1><p>${esc(text)}</p>${
      points.length ? `<ul>${points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}</div>`;
    s.classList.add("show");
  }, { eyebrow, title, text, points });
  await beat(hold);
}
const hideSlate = async (page) => {
  await page.evaluate(() => document.getElementById("demo-slate")?.classList.remove("show"));
  await beat(600);
};

/** Puts the ring around what's about to be clicked (null hides it). */
const ring = (page, box) =>
  page.evaluate((b) => {
    const r = document.getElementById("demo-ring");
    if (!r) return;
    if (!b) {
      r.style.opacity = "0";
      return;
    }
    const pad = 6;
    Object.assign(r.style, { left: `${b.x - pad}px`, top: `${b.y - pad}px`, width: `${b.width + pad * 2}px`, height: `${b.height + pad * 2}px`, opacity: "1" });
  }, box);

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
let mouse = { x: 640, y: 420 };

/** Glides the pointer there on an eased path. */
async function glide(page, x, y) {
  const from = mouse;
  const dist = Math.hypot(x - from.x, y - from.y);
  const steps = Math.max(12, Math.min(40, Math.round(dist / 18)));
  for (let i = 1; i <= steps; i++) {
    const t = ease(i / steps);
    await page.mouse.move(from.x + (x - from.x) * t, from.y + (y - from.y) * t);
    await beat(12);
  }
  mouse = { x, y };
}

/** Clicks with the pointer gliding there first and a ring around the target, so a viewer can follow. */
async function click(page, locator, opts = {}) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box) {
    await ring(page, box);
    await glide(page, box.x + box.width / 2, box.y + box.height / 2);
  }
  await beat(350);
  await locator.click(opts);
  await beat(250);
  await ring(page, null);
  await beat(650);
}

const pickBox = (page, name) => page.getByRole("checkbox", { name: `Pick ${name}`, exact: true }).filter({ visible: true }).first();

test("multi-select walkthrough on the tracker and the BOM", async () => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 800 } },
  });
  await context.addCookies(await testUserCookies());
  await context.addInitScript(OVERLAY, { accent: ACCENT, font: FONT });
  const page = await context.newPage();
  // the recording starts with the page, so times from here are times in the video
  const t0 = Date.now();
  const chapters = [];
  let step = { n: 0, title: "" };
  const chapter = (slug, title) => {
    chapters.push({ slug, title, start: (Date.now() - t0) / 1000 });
    step = { n: chapters.length, title };
  };
  const say = (text) => caption(page, text, step);
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  const db = localDb();
  const video = page.video();
  try {
    // ---- the tracker
    await page.goto(base + "/tracker", { waitUntil: "domcontentloaded" });
    await pickBox(page, "E2E bracket A").waitFor();
    await slate(page, {
      eyebrow: "3256 Tools · Fab tracker",
      title: "Change many parts at once",
      text: "Pick parts with their checkboxes, then edit, move or delete them together.",
    });
    await page.mouse.move(mouse.x, mouse.y);
    await hideSlate(page);
    chapter("1-pick", "Tick a box to pick a part, shift-click to pick a run");
    await say("Tracker: tick a part's box to pick it");
    await click(page, pickBox(page, "E2E bracket A"));
    const bar = page.getByRole("region", { name: "Change the picked parts" });
    await bar.getByText("1 part picked").waitFor();

    await say("Shift-click another box to pick every part in between");
    await click(page, pickBox(page, "E2E gusset"), { modifiers: ["Shift"] });
    // the rows sort by name, so B and C sit between them
    for (const name of ["E2E bracket B", "E2E bracket C"]) assert.ok(await pickBox(page, name).isChecked(), `shift-click picked ${name}`);
    await bar.getByText(/^\d+ parts picked/).waitFor();
    const picked = Number((await bar.getByText(/^\d+ parts picked/).textContent()).match(/\d+/)[0]);
    assert.ok(picked >= 4, `shift-click picked ${picked} parts`);

    chapter("2-bulk-edit", "Set priority and status for every picked part at once");
    await say(`Set the priority of all ${picked} at once`);
    await bar.getByRole("combobox", { name: "Set Priority on the picked parts" }).selectOption({ label: "#1" });
    await bar.getByRole("status").getByText(`Changed ${picked} parts`).waitFor();
    await beat(1500);

    await say("Or their status: each one goes through the same save as a single change");
    await bar.getByRole("combobox", { name: "Set Status on the picked parts" }).selectOption({ label: "Done with CAM" });
    await bar.getByRole("status").getByText(`Changed ${picked} parts`).waitFor();
    await beat(1500);

    chapter("3-stock-prompt", "A status that takes stock asks first");
    await say("A status that takes stock off the rack asks first");
    await bar.getByRole("combobox", { name: "Set Status on the picked parts" }).selectOption({ label: "Finished" });
    const ask = bar.getByRole("alert");
    await ask.getByText(/takes the uncut stock/).waitFor();
    await beat(2500);
    await click(page, ask.getByRole("button", { name: "cancel" }));
    await ask.waitFor({ state: "hidden" });

    chapter("4-pick-all-delete", "Pick every part shown, and delete with a confirmation");
    await say("The header box picks every part shown");
    await click(page, page.getByRole("checkbox", { name: "Pick every part shown" }).filter({ visible: true }).first());
    await bar.getByText(/^\d+ parts picked/).waitFor();
    await beat(1500);
    await click(page, bar.getByRole("button", { name: "clear" }));
    await bar.waitFor({ state: "hidden" });

    await say("Delete shows what will go and asks first");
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
    await say("BOM: the same boxes, and shift-click picks a run of lines");
    await click(page, pickBox(page, "E2E bearing 1/2in"));
    await click(page, pickBox(page, "E2E shaft collar"), { modifiers: ["Shift"] });
    const lines = page.getByText(/^\d+ picked$/);
    await lines.waitFor();
    const n = Number((await lines.textContent()).match(/\d+/)[0]);
    assert.equal(n, COTS.length, "shift-click from the first line to the last picks them all");
    await beat(2000);
    await say("Delete asks first here too");
    await click(page, page.getByRole("button", { name: "Delete…" }));
    const bomSheet = page.getByRole("dialog", { name: /^Delete \d+ lines\?$/ });
    await bomSheet.waitFor();
    await beat(2500);
    await click(page, bomSheet.getByRole("button", { name: "Cancel" }));
    await say("");
    const end = (Date.now() - t0) / 1000; // the last part's GIF stops before the closing card
    await slate(page, {
      eyebrow: "That's multi-select",
      title: "Pick once, change them all",
      text: "On the tracker and the COTS BOM:",
      points: [
        "Tick a box, or shift-click to pick a whole run",
        "Set status, priority, subsystem and more for every picked part",
        "Statuses that use stock, and deletes, ask first",
      ],
    }, 3500);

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
