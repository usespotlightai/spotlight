import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { describe, expect, it } from 'vitest';

describe('RunOutcome', () => {
  it('tells a run that failed before its agent was handed it from one whose agent failed', () => {
    expect(
      RunOutcome.of({
        exitCode: ExitCode.of(-1),
        failed: true,
        setupFailed: true,
      }).failure?.code,
    ).toBe('unprepared');
    expect(
      RunOutcome.of({ exitCode: ExitCode.of(-1), failed: true }).failure?.code,
    ).toBe('exited');
    expect(
      RunOutcome.of({
        exitCode: ExitCode.of(0),
        failed: false,
        setupFailed: true,
      }).failure,
    ).toBeNull();
  });

  it('tells a harness that exited at its provider’s usage limit from one whose agent failed (R10-36)', () => {
    const exitedWith = (detail: string) =>
      RunOutcome.of({ exitCode: ExitCode.of(1), failed: true, detail }).failure
        ?.code;

    expect(
      exitedWith(
        "Internal error: You've hit your 5-hour limit · resets 2:50am (UTC)",
      ),
    ).toBe('usage-limited');
    expect(exitedWith('Claude AI usage limit reached|1796814000')).toBe(
      'usage-limited',
    );
    expect(exitedWith('Error: 429 {"type":"rate_limit_error"}')).toBe(
      'usage-limited',
    );
    expect(exitedWith('Internal error: ENOSPC')).toBe('exited');
    expect(exitedWith('The test suite went over its time limit')).toBe(
      'exited',
    );
    expect(
      RunOutcome.of({
        exitCode: ExitCode.of(-1),
        failed: true,
        setupFailed: true,
        detail: 'usage limit reached',
      }).failure?.code,
    ).toBe('unprepared');
  });

  it('hands over only what a run finished of its own accord', () => {
    expect(
      RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }).handsOver,
    ).toBe(true);
    expect(
      RunOutcome.of({ exitCode: ExitCode.of(1), failed: true }).handsOver,
    ).toBe(false);
    expect(RunOutcome.stopped(ExitCode.of(0)).handsOver).toBe(false);
  });

  it('is cancelled when a run ends before a runner claims it', () => {
    const cancelled = RunOutcome.cancelled('The task moved on.');

    expect(cancelled.failure?.code).toBe('cancelled');
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.detail).toBe('The task moved on.');
  });
});
