import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import { RunCredentialRejected } from '@runs/domain/events/run-credential-rejected.event';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import { RunSecretsNotAllowed } from '@runs/domain/events/run-secrets-not-allowed.event';
import { RunUsageLimited } from '@runs/domain/events/run-usage-limited.event';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-10T11:46:00.000Z');
const RUNNER = RunnerId.of('runner_1');
const DETAIL =
  "Internal error: You've hit your 5-hour limit · resets 2:20pm (UTC)";
const LIMITED = RunOutcome.of({
  exitCode: ExitCode.of(1),
  failed: true,
  usageLimited: true,
  detail: DETAIL,
});
const NO_REPORT = HandoverReport.of({});

const quiet = (run: Run): Run => {
  run.pullEvents();
  return run;
};

const SPEC = RunSpec.of({
  command: { executable: 'sh', args: [] },
  briefing: 'Fix the queue.',
  handover: { options: [], noteLimit: 0 },
  resume: {},
});

const enqueued = (ordered = orderedFor.holdingTurn('task_1', 0)) =>
  Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('claude-code'),
    ...ordered,
    spec: SPEC,
  });

const claimed = (run: Run = enqueued()): Run =>
  quiet(run.claim(claimer(RUNNER), NOW));

const limited = (run: Run): Run =>
  run.complete(RUNNER, LIMITED, NO_REPORT, NOW);

describe('a run that meets its model account’s usage limit (R11-P3-4)', () => {
  it('goes back on the queue to wait the limit out when it works a task, and leaves its runner', () => {
    const run = limited(claimed());

    expect(run.state).toBe('queued');
    expect(run.hasEnded).toBe(false);
    expect(run.claimedBy).toBeNull();
    expect(run.attempt.number).toBe(2);
    expect(run.heldAttempts.map((each) => each.number)).toEqual([1]);

    const [event] = run.pullEvents();
    expect(event).toBeInstanceOf(RunUsageLimited);
    expect(event).toMatchObject({ runner: RUNNER, at: NOW });
  });

  it('fails with the attempts it made after six', () => {
    let run = limited(claimed());

    for (let attempt = 2; attempt < 6; attempt++) {
      run = limited(claimed(quiet(run)));
    }

    expect(run.state).toBe('queued');

    const last = limited(claimed(quiet(run)));

    expect(last.state).toBe('failed');
    expect(last.outcome?.failure?.code).toBe('usage-limited');
    expect(last.outcome?.attempts).toBe(6);
    expect(last.outcome?.detail).toBe(DETAIL);
    expect(last.pullEvents().some((each) => each instanceof RunEnded)).toBe(
      true,
    );
  });

  it('ends at once for a requester that re-runs it itself, such as a replay', () => {
    const run = limited(claimed(enqueued(orderedFor.isolated('replay_1'))));

    expect(run.hasEnded).toBe(true);
    expect(run.outcome?.failure?.code).toBe('usage-limited');
    expect(run.heldAttempts).toEqual([]);
  });

  it('ends at once when a person asked it to stop', () => {
    const run = limited(claimed().requestStop(NOW));

    expect(run.hasEnded).toBe(true);
    expect(run.heldAttempts).toEqual([]);
  });

  it('keeps its whole budget for runners lost later', () => {
    const again = claimed(quiet(limited(claimed())));
    const lost = quiet(again.expireLease(leaseEndOf(again)));

    expect(lost.state).toBe('queued');
    expect(lost.pullEvents().some((each) => each instanceof RunExhausted)).toBe(
      false,
    );
  });

  it('reads back the attempts the limit stopped', () => {
    const run = limited(claimed());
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

    expect(stored.heldAttempts.map((each) => each.number)).toEqual([1]);
  });
});

describe('a run whose model provider rejected the runner’s credential (R11-P3-14)', () => {
  const REJECTED = RunOutcome.of({
    exitCode: ExitCode.of(1),
    failed: true,
    credentialRejected: true,
    detail:
      'Authentication required: Failed to authenticate. API Error: 401 Invalid bearer token',
  });
  const rejected = (run: Run): Run =>
    run.complete(RUNNER, REJECTED, NO_REPORT, NOW);

  it('goes back on the queue to wait for the credential when it works a task, as never its agent’s failure', () => {
    const run = rejected(claimed());

    expect(run.state).toBe('queued');
    expect(run.heldAttempts.map((each) => each.number)).toEqual([1]);

    const [event] = run.pullEvents();
    expect(event).toBeInstanceOf(RunCredentialRejected);
    expect(event).toMatchObject({ runner: RUNNER, at: NOW });
  });

  it('ends as infrastructure for a requester that re-runs it itself, such as a replay', () => {
    const run = rejected(claimed(enqueued(orderedFor.isolated('replay_1'))));

    expect(run.hasEnded).toBe(true);
    expect(run.outcome?.failure?.code).toBe('credential-rejected');
    expect(run.outcome?.failure?.cause).toBe('infrastructure');
  });

  it('fails with the attempts it made after six', () => {
    let run = rejected(claimed());

    for (let attempt = 2; attempt < 6; attempt++) {
      run = rejected(claimed(quiet(run)));
    }

    const last = rejected(claimed(quiet(run)));

    expect(last.state).toBe('failed');
    expect(last.outcome?.failure?.code).toBe('credential-rejected');
    expect(last.outcome?.attempts).toBe(6);
  });
});

describe('a run whose operator took away the permission to use secrets while it was going on', () => {
  const NOT_ALLOWED = RunOutcome.of({
    exitCode: ExitCode.of(1),
    failed: true,
    secretsNotAllowed: true,
    credentialRejected: true,
    detail: 'Failed to authenticate. API Error: 403',
  });
  const refused = (run: Run): Run =>
    run.complete(RUNNER, NOT_ALLOWED, NO_REPORT, NOW, false, true);

  it('goes back on the queue to wait for the permission when it works a task, and leaves its runner', () => {
    const run = refused(claimed());

    expect(run.state).toBe('queued');
    expect(run.claimedBy).toBeNull();
    expect(run.attempt.number).toBe(2);
    expect(run.heldAttempts.map((each) => each.number)).toEqual([1]);

    const [event] = run.pullEvents();
    expect(event).toBeInstanceOf(RunSecretsNotAllowed);
    expect(event).toMatchObject({ runner: RUNNER, at: NOW });
  });

  it('ends as infrastructure for a requester that re-runs it itself, such as a replay', () => {
    const run = refused(claimed(enqueued(orderedFor.isolated('replay_1'))));

    expect(run.hasEnded).toBe(true);
    expect(run.outcome?.failure?.code).toBe('secrets-not-allowed');
    expect(run.outcome?.failure?.cause).toBe('infrastructure');
  });

  it('fails with the attempts it made after six', () => {
    let run = refused(claimed());

    for (let attempt = 2; attempt < 6; attempt++) {
      run = refused(claimed(quiet(run)));
    }

    const last = refused(claimed(quiet(run)));

    expect(last.state).toBe('failed');
    expect(last.outcome?.failure?.code).toBe('secrets-not-allowed');
    expect(last.outcome?.attempts).toBe(6);
  });
});

describe('a run that a person’s retry let through and that meets the hold again (R11-P3-91)', () => {
  const retryProbeLimited = (run: Run): Run =>
    run.complete(RUNNER, LIMITED, NO_REPORT, NOW, true);

  it('goes back on the queue at no cost, however often a retry lets it through', () => {
    let run = retryProbeLimited(claimed());

    for (let attempt = 2; attempt <= 10; attempt++) {
      run = retryProbeLimited(claimed(quiet(run)));
    }

    expect(run.state).toBe('queued');
    expect(run.heldAttempts).toEqual([]);
    expect(run.retryProbeAttempts).toHaveLength(10);
    expect(
      run.pullEvents().some((each) => each instanceof RunUsageLimited),
    ).toBe(true);
  });

  it('keeps the six attempts the limit may stop for the runs let through once the hold expired', () => {
    let run = retryProbeLimited(claimed());

    for (let attempt = 1; attempt < 6; attempt++) {
      run = limited(claimed(quiet(run)));
    }

    expect(run.state).toBe('queued');
    expect(run.heldAttempts).toHaveLength(5);
    expect(limited(claimed(quiet(run))).state).toBe('failed');
  });

  it('keeps its whole budget for runners lost later', () => {
    let run = retryProbeLimited(claimed());

    for (let attempt = 2; attempt <= 4; attempt++) {
      run = retryProbeLimited(claimed(quiet(run)));
    }

    const again = claimed(quiet(run));
    const lost = quiet(again.expireLease(leaseEndOf(again)));

    expect(lost.state).toBe('queued');
  });

  it('still ends at once for a requester that re-runs it itself, such as a replay', () => {
    const run = retryProbeLimited(
      claimed(enqueued(orderedFor.isolated('replay_1'))),
    );

    expect(run.hasEnded).toBe(true);
    expect(run.retryProbeAttempts).toEqual([]);
  });
});
