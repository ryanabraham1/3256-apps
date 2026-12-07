// tests/e2e/smoke.spec.ts
import { test, expect } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: '.env.local' });

// The stored browser state (global-setup) is signed in with 3256 Tools as a lead,
// so the root shows the landing chooser that forks between scouting and the lead
// dashboard.
test('a device that is not signed in sees only the 3256 Tools sign-in page', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  for (const path of ['/', '/scout', '/dashboard', '/analysis']) {
    await page.goto(path);
    await expect(page.getByTestId('sign-in-page')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('tools-sign-in')).toHaveText(/Sign in with 3256 Tools/);
  }
  await context.close();
});

test('app loads on the landing chooser and Scout reaches /scout', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('home-go-scout').click();
  await expect(page).toHaveURL(/\/scout$/, { timeout: 10_000 });
  await expect(page.getByTestId('scout-home')).toBeVisible({ timeout: 10_000 });
});

test('Lead Dashboard opens for a scouting lead', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByTestId('dashboard')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('tab', { name: 'Settings' })).toBeVisible();
});

test('/admin redirects into Lead Dashboard Settings', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/dashboard\?tab=settings$/, { timeout: 10_000 });
  await expect(page.getByTestId('setup-tab')).toBeVisible({ timeout: 10_000 });
});

test('Analysis is open with its desktop tabs (Alliance hidden for now)', async ({ page }) => {
  await page.goto('/analysis');
  await expect(page.getByTestId('analysis')).toBeVisible({ timeout: 10_000 });
  for (const label of ['Pit Display', 'Team', 'Match', 'Ranking']) {
    await expect(page.getByRole('tab', { name: label, exact: true })).toBeVisible();
  }
  // Hidden via HIDDEN_TABS in AnalysisScreen.tsx.
  await expect(page.getByRole('tab', { name: 'Alliance' })).toHaveCount(0);
});
