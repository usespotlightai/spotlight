import {
  ranBeforeItEnded,
  runEndingCauseOf,
} from '@runs/application/contracts/run-failure.contract';
import { describe, expect, it } from 'vitest';

describe('runEndingCauseOf', () => {
  it('says why a run failed, from how it ended', () => {
    expect(runEndingCauseOf({ cancelled: false, failure: 'refused' })).toBe(
      'refused',
    );
    expect(
      runEndingCauseOf({ cancelled: false, failure: 'unprovisioned' }),
    ).toBe('infrastructure');
    expect(runEndingCauseOf({ cancelled: false, failure: 'exited' })).toBe(
      'work',
    );
    expect(runEndingCauseOf({ cancelled: true, failure: null })).toBe(
      'cancelled',
    );
  });

  it('knows no cause for a run with no failure, or one its task superseded', () => {
    expect(runEndingCauseOf({ cancelled: false, failure: null })).toBeNull();
    expect(
      runEndingCauseOf({ cancelled: false, failure: 'superseded' }),
    ).toBeNull();
  });
});

describe('ranBeforeItEnded', () => {
  it('is false only for a run cancelled before its agent worked', () => {
    expect(ranBeforeItEnded({ cancelled: true, failure: null })).toBe(false);
    expect(ranBeforeItEnded({ cancelled: true, failure: 'cancelled' })).toBe(
      false,
    );
    expect(ranBeforeItEnded({ cancelled: true, failure: 'timed-out' })).toBe(
      true,
    );
    expect(ranBeforeItEnded({ cancelled: false, failure: null })).toBe(true);
    expect(ranBeforeItEnded({ cancelled: false, failure: 'refused' })).toBe(
      true,
    );
  });
});
