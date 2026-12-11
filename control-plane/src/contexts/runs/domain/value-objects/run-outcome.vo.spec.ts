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

  it('fails a turn its runner’s usage limit stopped as usage-limited, and one whose setup failed as unprepared all the same (R10-36)', () => {
    const failedWith = (input: {
      readonly usageLimited?: boolean;
      readonly setupFailed?: boolean;
    }) =>
      RunOutcome.of({
        exitCode: ExitCode.of(input.setupFailed ? -1 : 1),
        failed: true,
        detail: 'usage limit reached',
        ...input,
      }).failure?.code;

    expect(failedWith({ usageLimited: true })).toBe('usage-limited');
    expect(failedWith({})).toBe('exited');
    expect(failedWith({ usageLimited: true, setupFailed: true })).toBe(
      'unprepared',
    );
  });

  it('holds a run its provider both limited and turned away for the credential, since no reset time frees a rejected credential (R11-P3-14)', () => {
    const failedWith = (input: {
      readonly usageLimited?: boolean;
      readonly credentialRejected?: boolean;
      readonly setupFailed?: boolean;
    }) =>
      RunOutcome.of({
        exitCode: ExitCode.of(input.setupFailed ? -1 : 1),
        failed: true,
        detail: 'API Error: 401 Invalid bearer token',
        ...input,
      }).failure?.code;

    expect(failedWith({ credentialRejected: true })).toBe(
      'credential-rejected',
    );
    expect(failedWith({ credentialRejected: true, usageLimited: true })).toBe(
      'credential-rejected',
    );
    expect(failedWith({ credentialRejected: true, setupFailed: true })).toBe(
      'unprepared',
    );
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
