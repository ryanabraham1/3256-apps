// src/sync/__tests__/classifyError.test.ts
import { describe, it, expect } from 'vitest';
import {
  classifySyncError,
  isAutoRepairableReportValidationError,
  isSharedOutage,
  isNetworkFailure,
} from '../classifyError';

describe('classifySyncError', () => {
  describe('transient (→ retry with backoff)', () => {
    it('classifies a fetch TypeError as transient', () => {
      expect(classifySyncError(new TypeError('Failed to fetch'))).toBe('transient');
    });

    it('classifies a NetworkError-message object as transient', () => {
      expect(classifySyncError({ message: 'NetworkError when attempting to fetch resource' })).toBe(
        'transient',
      );
    });

    it('classifies any TypeError as transient', () => {
      expect(classifySyncError(new TypeError('Load failed'))).toBe('transient');
    });

    it('classifies HTTP 500 as transient', () => {
      expect(classifySyncError({ status: 500 })).toBe('transient');
    });

    it('classifies HTTP 503 (string code) as transient', () => {
      expect(classifySyncError({ code: '503' })).toBe('transient');
    });

    it('classifies HTTP 408 (request timeout) as transient', () => {
      expect(classifySyncError({ status: 408 })).toBe('transient');
    });

    it('classifies HTTP 429 (rate limited) as transient', () => {
      expect(classifySyncError({ status: 429 })).toBe('transient');
    });

    it('classifies a null/empty response as transient', () => {
      expect(classifySyncError(null)).toBe('transient');
      expect(classifySyncError(undefined)).toBe('transient');
    });

    it('classifies Postgres connection/resource/serialization SQLSTATEs as transient', () => {
      expect(classifySyncError({ code: '08006' })).toBe('transient'); // connection_failure
      expect(classifySyncError({ code: '08003' })).toBe('transient'); // connection_does_not_exist
      expect(classifySyncError({ code: '53300' })).toBe('transient'); // too_many_connections
      expect(classifySyncError({ code: '57P03' })).toBe('transient'); // cannot_connect_now
      expect(classifySyncError({ code: '40001' })).toBe('transient'); // serialization_failure
      expect(classifySyncError({ code: '40P01' })).toBe('transient'); // deadlock_detected
    });

    it('classifies an unknown/ambiguous error as transient', () => {
      expect(classifySyncError({ message: 'something weird' })).toBe('transient');
      expect(classifySyncError('plain string')).toBe('transient');
      expect(classifySyncError({})).toBe('transient');
    });
  });

  describe('terminal (→ dead-letter)', () => {
    it('classifies the ownership-gate code 42501 as terminal', () => {
      expect(classifySyncError({ code: '42501' })).toBe('terminal');
    });

    it.each(['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003'])(
      'classifies %s (PostgREST cannot reach the database) as a transient shared outage',
      (code) => {
        expect(classifySyncError({ code, message: 'no status on the error' })).toBe('transient');
        expect(isSharedOutage({ code, message: 'no status on the error' })).toBe(true);
      },
    );

    it('classifies a PostgREST validation code (PGRST204) as terminal', () => {
      expect(classifySyncError({ code: 'PGRST204', message: 'column not found' })).toBe('terminal');
    });

    it('classifies HTTP 400 (bad request) as terminal', () => {
      expect(classifySyncError({ status: 400 })).toBe('terminal');
    });

    it('classifies HTTP 401 (unauthorized) as terminal', () => {
      expect(classifySyncError({ status: 401 })).toBe('terminal');
    });

    it('classifies HTTP 403 (forbidden) as terminal', () => {
      expect(classifySyncError({ status: 403 })).toBe('terminal');
    });

    it('classifies HTTP 422 (validation) as terminal', () => {
      expect(classifySyncError({ status: 422 })).toBe('terminal');
    });

    it('classifies a string 4xx code (other than 408/429) as terminal', () => {
      expect(classifySyncError({ code: '404' })).toBe('terminal');
    });

    it('still classifies the one-active-report unique violation 23505 as terminal', () => {
      // It dead-letters immediately; useSync requeues dead-letters each session.
      expect(classifySyncError({ code: '23505' })).toBe('terminal');
    });
  });
});

describe('isSharedOutage (only these may open the cross-outbox circuit)', () => {
  it('matches network gaps, 408/429, 5xx and connection-class SQLSTATEs', () => {
    expect(isSharedOutage(new TypeError('Failed to fetch'))).toBe(true);
    expect(isSharedOutage({ message: 'TypeError: Failed to fetch', code: '' })).toBe(true);
    expect(isSharedOutage({ message: 'TypeError: Load failed', code: '' })).toBe(true);
    expect(isSharedOutage({ status: 503, message: 'unavailable' })).toBe(true);
    expect(isSharedOutage({ status: 429, message: 'slow down' })).toBe(true);
    expect(isSharedOutage({ code: '503', message: 'gateway' })).toBe(true);
    expect(isSharedOutage({ code: '53300', message: 'too many connections' })).toBe(true);
  });

  it('does NOT match per-row transients: unknown shapes, custom client codes, plain Errors', () => {
    expect(isSharedOutage(new Error('The object exceeded the maximum allowed size'))).toBe(false);
    expect(isSharedOutage({ code: 'PIT_SYNC_CONTRACT', message: 'invalid status' })).toBe(false);
    expect(isSharedOutage({ message: 'something odd happened' })).toBe(false);
    expect(isSharedOutage(null)).toBe(false);
  });
});

describe('isAutoRepairableReportValidationError', () => {
  it.each([
    'fuel burst value is outside its range',
    'auto_path is malformed',
    'defense_intervals contains a malformed interval',
    'climb_level must be a JSON number',
    'inactive_first_source is invalid',
  ])('accepts sanitizer-covered validator failure: %s', (message) => {
    expect(isAutoRepairableReportValidationError(message)).toBe(true);
  });

  it.each([
    'match report identity fields are required',
    'match report seat is invalid',
    'unsupported match report schema_version: 99',
    'violates foreign key constraint match_scouting_report_match_key_fkey',
    'Match report upload conflicted with server revision 7',
    'Failed to fetch',
  ])('keeps unsafe or non-validation recovery manual: %s', (message) => {
    expect(isAutoRepairableReportValidationError(message)).toBe(false);
  });

  it.each([
    'match report string field exceeds its limit',
    'invalid input syntax for type uuid: id',
    'invalid input syntax for type uuid: scout_id',
    'violates foreign key constraint match_scouting_report_target_team_number_fkey',
    'Match report upload stale with server revision 9',
  ])('never guesses identity or concurrency data for: %s', (message) => {
    expect(isAutoRepairableReportValidationError(message)).toBe(false);
  });
});

describe('a "sign in with 3256 Tools" refusal', () => {
  const refusal = { code: 'PT401', details: 'not_signed_in', message: 'Sign in' };
  it('keeps the report queued without counting an attempt', () => {
    expect(classifySyncError(refusal)).toBe('transient');
    expect(isNetworkFailure(refusal)).toBe(true);
    expect(isSharedOutage(refusal)).toBe(true);
  });
});
