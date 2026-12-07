import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { e2eEnv, shotPath, testUserCookies } from "./helpers.mjs";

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
    await page.waitForURL("**/work/projects/e2e00000-0000-4000-8000-0000000000f1");
    await page.getByText("E2E check roller clearance", { exact: true }).waitFor();
    assert.equal(await tasks.getAttribute("aria-current"), "page");
    await page.screenshot({ path: shotPath("project-tasks-laptop-dark") });

    const details = tabs.getByRole("button", { name: "Toggle project details" });
    await details.click();
    assert.equal(await details.getAttribute("aria-pressed"), "false");
    assert.equal(await page.getByRole("heading", { name: "Properties", exact: true }).count(), 0);
    await details.click();
    await page.getByRole("heading", { name: "Properties", exact: true }).waitFor();

    await tabs.getByRole("button", { name: "Overview" }).click();
    await page.getByRole("heading", { name: "E2E intake project", exact: true }).waitFor();

    await page.goBack();
    await page.waitForURL("**/work/projects");
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    await project.click();
    await page.waitForURL("**/work/projects/e2e00000-0000-4000-8000-0000000000f1");
    await page.getByText("E2E check roller clearance", { exact: true }).waitFor();
    assert.equal(await tasks.getAttribute("aria-current"), "page");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
