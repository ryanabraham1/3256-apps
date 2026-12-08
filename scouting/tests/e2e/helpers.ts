// tests/e2e/helpers.ts — shared E2E helpers. The browser storage state from
// global-setup is already signed in with 3256 Tools as a lead; pickScouter()
// signs the device in as a particular scout the way tools-sign-in would.
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';

/** Open the Lead Dashboard (the stored sign-in is a scouting lead). */
export async function openLeadDashboard(page: Page, path = '/dashboard'): Promise<void> {
  await page.goto(path);
  await expect(page.getByTestId('dashboard')).toBeVisible({ timeout: 15_000 });
}

/**
 * Record a 3256 Tools sign-in for this page's anonymous session, as the
 * tools-sign-in Edge Function does after checking a token, and remember it in
 * the page so the app treats the device as signed in.
 */
export async function signInDeviceAs(page: Page, name: string, lead = true): Promise<void> {
  const uid = await page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) ?? '';
      if (/^sb-.*-auth-token$/.test(key)) {
        return (JSON.parse(localStorage.getItem(key) ?? '{}') as { user?: { id?: string } }).user?.id ?? null;
      }
    }
    return null;
  });
  if (!uid) throw new Error('signInDeviceAs: the page has no anonymous session');
  const admin = createClient(process.env.VITE_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await admin.rpc('complete_tools_sign_in', {
    p_auth_uid: uid,
    p_name: name,
    p_is_lead: lead,
    p_jti: randomBytes(16).toString('base64url'),
    p_expires_at: new Date(Date.now() + 120_000).toISOString(),
  });
  if (error) throw new Error(`complete_tools_sign_in failed: ${error.message}`);
  await page.evaluate(
    (access) => localStorage.setItem('tools_sign_in', JSON.stringify(access)),
    { name, lead },
  );
}

/** Make exactly one event active (mirrors the app's setActiveEvent). */
export async function setActiveEvent(admin: SupabaseClient, eventKey: string): Promise<void> {
  const { error } = await admin.rpc('set_active_event', { p_event_key: eventKey });
  if (error) throw new Error(`setActiveEvent failed: ${error.message}`);
}

/** Ensure a roster name exists (idempotent — ignores duplicate 23505). */
export async function ensureRosterName(admin: SupabaseClient, name: string): Promise<void> {
  // Unique index is on lower(name) (expression index) — on_conflict can't target it;
  // plain insert and tolerate the duplicate. Needs the service-role client: the
  // browser can no longer add roster names (only a 3256 Tools sign-in does).
  const { error } = await admin.from('scouter_roster').insert({ name });
  if (error && error.code !== '23505') {
    throw new Error(`ensureRosterName failed: ${error.message}`);
  }
}

/**
 * Sign in as a scouter and land on the scouting home. Requires an active event;
 * the name is added to the roster on sign-in.
 */
export async function pickScouter(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await signInDeviceAs(page, name);
  await page.goto('/scout');
  await expect(page.getByTestId('scout-manual-pick')).toBeVisible({ timeout: 15_000 });
}

/** Ensure Strategy has a complete six-team matchup even after an event ends. */
export async function ensureStrategyMatchup(page: Page): Promise<void> {
  await expect(page.getByTestId('dash-strategy')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('tab', { name: 'Analytics', exact: true }).click();
  if (await page.getByTestId('dash-matchup-panel').isVisible().catch(() => false)) return;

  await page.getByTestId('dash-strategy-edit-teams').click();
  const teams = {
    'manual-team-red1': '254',
    'manual-team-red2': '100',
    'manual-team-red3': '581',
    'manual-team-blue1': '3256',
    'manual-team-blue2': '10372',
    'manual-team-blue3': '6814',
  };
  for (const [testid, team] of Object.entries(teams)) {
    await page.getByTestId(testid).fill(team);
  }
  await page.getByTestId('manual-teams-apply').click();
  await page.getByRole('tab', { name: 'Analytics', exact: true }).click();
  await expect(page.getByTestId('dash-matchup-panel')).toBeVisible({ timeout: 15_000 });
}
