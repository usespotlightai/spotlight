import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import { RunUnfetched } from '@runs/domain/events/run-unfetched.event';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-10T09:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

const RUNNER = RunnerId.of('runner_1');
const DETAIL =
  "The runner couldn't prepare the run. Error: prepare: git fetch in api: exit status 128: fatal: unable to access 'http://127.0.0.1:1/run_1/api/': The requested URL returned error: 403";

const failedSetup = (unfetched: boolean) =>
  RunOutcome.of({
    exitCode: ExitCode.notRun(),
    failed: true,
    setupFailed: true,
    unfetched,
    detail: DETAIL,
  });
const UNFETCHED = failedSetup(true);
const NO_REPORT = HandoverReport.of({});

const quiet = (run: Run): Run => {
  run.pullEvents();
  return run;
};

const claimedAt = (now: Date, run?: Run): Run =>
  quiet(
    (
      run ??
      Run.enqueue({
        id: RunId.of('run_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        harness: HarnessId.of('dev'),
        ...orderedFor.holdingTurn('task_1', 0),
        spec: RunSpec.of({
          command: { executable: 'sh', args: [] },
          briefing: 'Fix the queue.',
          handover: { options: [], noteLimit: 0 },
          resume: {},
        }),
      })
    ).claim(claimer(RUNNER), now),
  );

const unfetchedAt = (run: Run, now: Date): Run =>
  run.complete(RUNNER, UNFETCHED, NO_REPORT, now);

describe('a run whose runner GitHub refused a fetch for a reason that passes (R11-P3-1)', () => {
  it('goes back on the queue for another attempt after a wait, and leaves its runner', () => {
    const run = unfetchedAt(claimedAt(NOW), NOW);

    expect(run.state).toBe('queued');
    expect(run.hasEnded).toBe(false);
    expect(run.claimedBy).toBeNull();
    expect(run.attempt.number).toBe(2);
    expect(run.unfetchedAttempts.map((each) => each.number)).toEqual([1]);
    expect(run.claimableAt(later(29_999))).toBe(false);
    expect(run.claimableAt(later(30_000))).toBe(true);

    const [event] = run.pullEvents();
    expect(event).toBeInstanceOf(RunUnfetched);
    expect(event).toMatchObject({
      runner: RUNNER,
      at: NOW,
      retryAt: later(30_000),
    });
  });

  it('waits twice as long each time, then fails with the attempts it made', () => {
    const second = unfetchedAt(
      claimedAt(later(30_000), unfetchedAt(claimedAt(NOW), NOW)),
      later(30_000),
    );

    expect(second.claimableAt(later(30_000 + 59_999))).toBe(false);
    expect(second.claimableAt(later(30_000 + 60_000))).toBe(true);

    const third = unfetchedAt(claimedAt(later(90_000), second), later(90_000));

    expect(third.claimableAt(later(90_000 + 119_999))).toBe(false);
    expect(third.claimableAt(later(90_000 + 120_000))).toBe(true);

    const last = unfetchedAt(claimedAt(later(210_000), third), later(210_000));

    expect(last.state).toBe('failed');
    expect(last.outcome?.failure?.code).toBe('unfetched');
    expect(last.outcome?.attempts).toBe(4);
    expect(last.outcome?.detail).toBe(DETAIL);
    expect(last.pullEvents().some((each) => each instanceof RunEnded)).toBe(
      true,
    );
  });

  it('ends at once on a setup that failed for its own reasons', () => {
    const run = claimedAt(NOW).complete(
      RUNNER,
      failedSetup(false),
      NO_REPORT,
      NOW,
    );

    expect(run.state).toBe('failed');
    expect(run.outcome?.failure?.code).toBe('unprepared');
    expect(run.unfetchedAttempts).toEqual([]);
  });

  it('ends at once when a person asked it to stop', () => {
    const run = unfetchedAt(claimedAt(NOW).requestStop(NOW), NOW);

    expect(run.hasEnded).toBe(true);
    expect(run.unfetchedAttempts).toEqual([]);
  });

  it('keeps its whole budget for runners lost later', () => {
    const again = claimedAt(later(30_000), unfetchedAt(claimedAt(NOW), NOW));
    const lost = quiet(again.expireLease(leaseEndOf(again)));

    expect(lost.state).toBe('queued');
    expect(lost.pullEvents().some((each) => each instanceof RunExhausted)).toBe(
      false,
    );
  });

  it('reads back the attempts GitHub refused', () => {
    const run = unfetchedAt(claimedAt(NOW), NOW);
    const stored = Run.rehydrate({
      ...run,
      ...run.ordered,
      attempt: run.attempt.number,
      suspendedAttempts: run.suspendedAttempts.map((each) => each.number),
      unfetchedAttempts: run.unfetchedAttempts.map((each) => each.number),
      heldAttempts: run.heldAttempts.map((each) => each.number),
      timedOutAttempts: run.timedOutAttempts.map((each) => each.number),
      retryProbeAttempts: run.retryProbeAttempts.map((each) => each.number),
    });

    expect(stored.unfetchedAttempts.map((each) => each.number)).toEqual([1]);
    expect(stored.claimableAt(later(29_999))).toBe(false);
  });
});
