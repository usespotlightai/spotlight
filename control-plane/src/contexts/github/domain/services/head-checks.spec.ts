import { HeadChecks } from '@github/domain/services/head-checks';
import { describe, expect, it } from 'vitest';

describe('HeadChecks', () => {
  it('takes a check that has not completed as pending', () => {
    expect(HeadChecks.stateOfRun({ status: 'queued', conclusion: null })).toBe(
      'pending',
    );
    expect(
      HeadChecks.stateOfRun({ status: 'completed', conclusion: null }),
    ).toBe('pending');
  });

  it('takes success, neutral and skipped as passed, and any other end as failed', () => {
    for (const conclusion of ['success', 'neutral', 'skipped']) {
      expect(HeadChecks.stateOfRun({ status: 'completed', conclusion })).toBe(
        'passed',
      );
    }
    for (const conclusion of [
      'failure',
      'timed_out',
      'startup_failure',
      'cancelled',
      'action_required',
      'stale',
    ]) {
      expect(HeadChecks.stateOfRun({ status: 'completed', conclusion })).toBe(
        'failed',
      );
    }
  });

  it('rolls the checks up the way GitHub does', () => {
    const passed = { status: 'completed', conclusion: 'success' };
    const running = { status: 'in_progress', conclusion: null };
    const failed = { status: 'completed', conclusion: 'failure' };

    expect(HeadChecks.stateOf([])).toBe('none');
    expect(HeadChecks.stateOf([passed, passed])).toBe('passing');
    expect(HeadChecks.stateOf([passed, running])).toBe('pending');
    expect(HeadChecks.stateOf([running, failed])).toBe('failing');
  });
});
