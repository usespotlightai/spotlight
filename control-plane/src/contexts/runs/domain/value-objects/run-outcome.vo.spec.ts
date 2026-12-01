import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { describe, expect, it } from 'vitest';

describe('RunOutcome', () => {
  describe('the usage limit it reports', () => {
    const NOW = new Date('2026-11-30T03:00:00.000Z');
    const LIMIT =
      "Internal error: You've hit your weekly limit · resets 3pm (UTC)";

    it('is the harness error of an agent that exited', () => {
      expect(
        RunOutcome.of({
          exitCode: ExitCode.of(1),
          failed: true,
          detail: LIMIT,
        })
          .usageLimitAt(NOW)
          ?.resetsAt.toISOString(),
      ).toBe('2026-11-30T15:00:00.000Z');
    });

    it('is none for a run that failed before the agent started, or that did not fail', () => {
      expect(
        RunOutcome.of({
          exitCode: ExitCode.of(-1),
          failed: true,
          setupFailed: true,
          detail: LIMIT,
        }).usageLimitAt(NOW),
      ).toBeNull();
      expect(
        RunOutcome.of({
          exitCode: ExitCode.of(0),
          failed: false,
          detail: LIMIT,
        }).usageLimitAt(NOW),
      ).toBeNull();
    });
  });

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
