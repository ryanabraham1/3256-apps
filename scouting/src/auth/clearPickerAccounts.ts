// One-time cleanup for devices that used the old name picker. Scouting accounts
// now come only from 3256 Tools, so the first time this build starts it forgets
// the picked name and cached scout identities from before. The device's 3256
// Tools sign-in (`tools_sign_in`) and every saved or unsynced report are kept.
// Runs before the app renders, so nothing reads the old values first.

const DONE_KEY = 'picker_accounts_cleared_v1';

const PICKER_KEYS = [
  'my_scouter_name',
  'scouter_logged_out',
  'cached_scout_row',
  'scout_identity_cache_v1',
] as const;

/** Clear picker-era identity once per device. Returns true if it cleared. */
export function clearPickerAccounts(storage: Storage = window.localStorage): boolean {
  try {
    if (storage.getItem(DONE_KEY) === '1') return false;
    for (const key of PICKER_KEYS) storage.removeItem(key);
    storage.setItem(DONE_KEY, '1');
    return true;
  } catch {
    // Storage blocked: nothing was remembered to clear.
    return false;
  }
}
