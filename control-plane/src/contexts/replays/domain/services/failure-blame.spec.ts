import {
  blamesTheCandidate,
  neverReachedTheAgent,
  runAgainAfter,
} from '@replays/domain/services/failure-blame';
import { reasonOf } from '@replays/domain/value-objects/entry-reason';
import { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-10T15:36:25.000Z');

const failedWith = (failure: string) =>
  RunEnd.of({
    result: 'failed',
    failure,
    stopped: false,
    asked: false,
    next: null,
    at: AT,
  });

describe('a replay whose model provider rejected the runner’s credential (R11-P3-14)', () => {
  it('blames no candidate, and runs again once the hold may have lifted', () => {
    const end = failedWith('credential-rejected');

    expect(blamesTheCandidate(end)).toBe(false);
    expect(runAgainAfter(end).allowsRetry).toBe(true);
    expect(runAgainAfter(end).nextAttemptAt(1, AT)).toEqual(
      new Date(AT.getTime() + 15 * 60_000),
    );
    expect(blamesTheCandidate(failedWith('exited'))).toBe(true);
    expect(runAgainAfter(failedWith('exited')).allowsRetry).toBe(false);
  });

  it('never reached the agent, as a run its agent failed did', () => {
    const entry = (detail: string, succeeded: boolean | null = null) => ({
      succeeded,
      reasons: [reasonOf('run-failed', detail)],
    });

    expect(neverReachedTheAgent(entry('credential-rejected'))).toBe(true);
    expect(neverReachedTheAgent(entry('unprepared'))).toBe(true);
    expect(neverReachedTheAgent(entry('exited', false))).toBe(false);
    expect(neverReachedTheAgent(entry('usage-limited'))).toBe(false);
  });
});

describe('a replay whose operator stopped letting the platform pool use secrets', () => {
  it('blames no candidate, runs again later and counts as one whose agent had started', () => {
    const end = failedWith('secrets-not-allowed');

    expect(blamesTheCandidate(end)).toBe(false);
    expect(runAgainAfter(end).nextAttemptAt(1, AT)).toEqual(
      new Date(AT.getTime() + 15 * 60_000),
    );
    expect(
      neverReachedTheAgent({
        succeeded: null,
        reasons: [reasonOf('run-failed', 'secrets-not-allowed')],
      }),
    ).toBe(false);
  });
});
