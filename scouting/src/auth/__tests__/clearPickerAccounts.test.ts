import { beforeEach, describe, expect, it } from 'vitest';
import { clearPickerAccounts } from '../clearPickerAccounts';

describe('clearPickerAccounts', () => {
  beforeEach(() => localStorage.clear());

  it('forgets the picked name and cached identities, keeping the 3256 Tools sign-in', () => {
    localStorage.setItem('my_scouter_name', 'Ike');
    localStorage.setItem('scouter_logged_out', '1');
    localStorage.setItem('cached_scout_row', '{"id":"x"}');
    localStorage.setItem('scout_identity_cache_v1', '{}');
    localStorage.setItem('tools_sign_in', '{"name":"Ike Smith","lead":false}');
    localStorage.setItem('active_event_key', '2026cc');

    expect(clearPickerAccounts()).toBe(true);

    expect(localStorage.getItem('my_scouter_name')).toBeNull();
    expect(localStorage.getItem('scouter_logged_out')).toBeNull();
    expect(localStorage.getItem('cached_scout_row')).toBeNull();
    expect(localStorage.getItem('scout_identity_cache_v1')).toBeNull();
    expect(localStorage.getItem('tools_sign_in')).toBe('{"name":"Ike Smith","lead":false}');
    expect(localStorage.getItem('active_event_key')).toBe('2026cc');
  });

  it('runs only once, so later sign-ins are left alone', () => {
    expect(clearPickerAccounts()).toBe(true);
    localStorage.setItem('my_scouter_name', 'Ike Smith');
    expect(clearPickerAccounts()).toBe(false);
    expect(localStorage.getItem('my_scouter_name')).toBe('Ike Smith');
  });
});
