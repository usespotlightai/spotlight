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

  it('judges a reading without a status, as a job step is read, by its conclusion alone', () => {
    expect(HeadChecks.stateOfRun({ status: null, conclusion: 'failure' })).toBe(
      'failed',
    );
    expect(HeadChecks.stateOfRun({ status: null, conclusion: 'success' })).toBe(
      'passed',
    );
    expect(HeadChecks.stateOfRun({ status: null, conclusion: null })).toBe(
      'pending',
    );
  });

  it('takes success, neutral and skipped as passed', () => {
    for (const conclusion of ['success', 'neutral', 'skipped']) {
      expect(HeadChecks.stateOfRun({ status: 'completed', conclusion })).toBe(
        'passed',
      );
    }
  });

  it('takes cancelled and stale as cancelled, not failed, as when a newer push superseded the check', () => {
    for (const conclusion of ['cancelled', 'stale']) {
      const run = { status: 'completed', conclusion };

      expect(HeadChecks.stateOfRun(run)).toBe('cancelled');
      expect(HeadChecks.failed(run)).toBe(false);
    }
  });

  it('takes failure, timed_out, startup_failure and action_required as failed', () => {
    for (const conclusion of [
      'failure',
      'timed_out',
      'startup_failure',
      'action_required',
    ]) {
      const run = { status: 'completed', conclusion };

      expect(HeadChecks.stateOfRun(run)).toBe('failed');
      expect(HeadChecks.failed(run)).toBe(true);
    }
  });

  it('does not take a check that has not ended as failed', () => {
    expect(HeadChecks.failed({ status: 'in_progress', conclusion: null })).toBe(
      false,
    );
    expect(
      HeadChecks.failed({ status: 'completed', conclusion: 'success' }),
    ).toBe(false);
  });

  it('judges a check that ended by its conclusion alone', () => {
    expect(HeadChecks.stateOfConclusion('success')).toBe('passed');
    expect(HeadChecks.stateOfConclusion('stale')).toBe('cancelled');
    expect(HeadChecks.stateOfConclusion('timed_out')).toBe('failed');
    expect(HeadChecks.stateOfConclusion(null)).toBe('pending');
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

  it('rolls a cancelled check up as cancelled only when none failed and none still runs', () => {
    const passed = { status: 'completed', conclusion: 'success' };
    const running = { status: 'in_progress', conclusion: null };
    const failed = { status: 'completed', conclusion: 'failure' };
    const cancelled = { status: 'completed', conclusion: 'cancelled' };

    expect(HeadChecks.stateOf([passed, cancelled])).toBe('cancelled');
    expect(HeadChecks.stateOf([cancelled, running])).toBe('pending');
    expect(HeadChecks.stateOf([cancelled, failed])).toBe('failing');
  });
});
