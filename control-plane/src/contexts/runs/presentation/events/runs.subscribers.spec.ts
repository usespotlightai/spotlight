import type { RunTokensPort } from '@identity/application/ports/run-tokens.port';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import { RunCredentials } from '@runs/application/services/run-credentials.service';
import type { RunnerLeases } from '@runs/application/services/runner-leases.service';
import type { SandboxLeases } from '@runs/application/services/sandbox-leases.service';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import { RunLeaseExpired } from '@runs/domain/events/run-lease-expired.event';
import { RunReservationDropped } from '@runs/domain/events/run-reservation-dropped.event';
import { RunSuspended } from '@runs/domain/events/run-suspended.event';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { runsSubscribers } from '@runs/presentation/events/runs.subscribers';
import type { RunGrantsPort } from '@secrets/application/ports/run-grants.port';
import {
  LINE_CHANGED,
  type LineChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-changed.integration-event';
import {
  WORKSPACE_RUNNERS_CHANGED,
  type WorkspaceRunnersChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-runners-changed.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

describe('runsSubscribers', () => {
  const lineChanged = (deleted: boolean): LineChangedIntegrationEvent => ({
    kind: LINE_CHANGED,
    lineId: 'line_1',
    workspaceId: 'ws_1',
    teamId: 'team_1',
    version: 2,
    lineKey: 'review',
    lineName: 'Review',
    deleted,
    stations: [],
    stationIds: [],
    sourceCommit: null,
  });

  const following = () => {
    const queuedRunStores = partial<QueuedRunStores>({
      lineChanged: vi.fn(async () => {}),
      workspaceChanged: vi.fn(async () => {}),
    });
    const subscribers = runsSubscribers(
      partial<Parameters<typeof runsSubscribers>[0]>({ queuedRunStores }),
    );
    const named = (name: string) =>
      subscribers.find((each) => each.name === name);

    return { queuedRunStores, named };
  };

  it('moves queued runs to the store their line names once the line changes, but not once it is deleted', async () => {
    const { queuedRunStores, named } = following();
    const moving = named('runs.move-queued-runs-to-their-line-store');

    await moving?.handle(lineChanged(false), anOutboxRecord());
    await moving?.handle(lineChanged(true), anOutboxRecord());

    expect(queuedRunStores.lineChanged).toHaveBeenCalledTimes(1);
    expect(queuedRunStores.lineChanged).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      LineId.of('line_1'),
    );
  });

  it('moves queued runs to the store the workspace names once its runners change', async () => {
    const { queuedRunStores, named } = following();

    const changed: WorkspaceRunnersChangedIntegrationEvent = {
      kind: WORKSPACE_RUNNERS_CHANGED,
      workspaceId: 'ws_1',
    };

    await named('runs.move-queued-runs-to-their-workspace-store')?.handle(
      changed,
      anOutboxRecord(),
    );

    expect(queuedRunStores.workspaceChanged).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
    );
  });

  it('tells Secrets to end what a run was granted once the run ends', async () => {
    const endedFor = vi.fn(async () => {});
    const ending = runsSubscribers(
      partial<Parameters<typeof runsSubscribers>[0]>({
        credentials: new RunCredentials(
          partial<RunGrantsPort>({ endedFor }),
          partial<RunTokensPort>({}),
        ),
      }),
    ).find((each) => each.name === 'runs.end-secret-grants-of-ended-run');

    await ending?.handle(
      new RunCancelled(
        RunId.of('run_1'),
        WorkspaceId.of('ws_1'),
        orderedFor.spec().requester,
        RunAttempt.of(RunId.of('run_1'), 2),
        false,
        false,
        new Date('2026-09-27T09:00:00.000Z'),
      ),
      anOutboxRecord(),
    );

    expect(ending?.kinds).toEqual([
      'run.ended',
      'run.exhausted',
      'run.cancelled',
    ]);
    expect(endedFor).toHaveBeenCalledWith({
      workspaceId: 'ws_1',
      runId: 'run_1',
      attempt: 2,
    });
  });

  it('tells Secrets that the lease of an attempt is lost when it expires', async () => {
    const leaseLost = vi.fn(async () => {});
    const losing = runsSubscribers(
      partial<Parameters<typeof runsSubscribers>[0]>({
        credentials: new RunCredentials(
          partial<RunGrantsPort>({ leaseLost }),
          partial<RunTokensPort>({}),
        ),
      }),
    ).find((each) => each.name === 'runs.lose-secret-lease-of-ended-attempt');
    const run = RunId.of('run_1');
    const workspace = WorkspaceId.of('ws_1');

    await losing?.handle(
      new RunLeaseExpired(
        run,
        workspace,
        RunnerId.of('runner_1'),
        new Date('2026-09-27T09:00:00.000Z'),
        RunAttempt.of(run, 1),
      ),
      anOutboxRecord(),
    );

    await losing?.handle(
      new RunSuspended(
        run,
        workspace,
        orderedFor.holdingTurn('task_1', 0).requester,
        RunnerId.of('runner_1'),
        new Date('2026-09-27T09:05:00.000Z'),
        RunAttempt.of(run, 2),
      ),
      anOutboxRecord(),
    );

    expect(losing?.kinds).toEqual(['run.lease-expired', 'run.suspended']);
    expect(leaseLost.mock.calls).toEqual([
      [{ workspaceId: 'ws_1', runId: 'run_1', attempt: 1 }],
      [{ workspaceId: 'ws_1', runId: 'run_1', attempt: 2 }],
    ]);
  });

  it('revokes every token issued for a run once it ends, and an attempt’s once its lease expires or the run is suspended', async () => {
    const revokeFor = vi.fn(async () => {});
    const subscribers = runsSubscribers(
      partial<Parameters<typeof runsSubscribers>[0]>({
        credentials: new RunCredentials(
          partial<RunGrantsPort>({}),
          partial<RunTokensPort>({ revokeFor }),
        ),
      }),
    );
    const named = (name: string) =>
      subscribers.find((each) => each.name === name);
    const run = RunId.of('run_1');
    const workspace = WorkspaceId.of('ws_1');

    await named('runs.revoke-tokens-of-ended-run')?.handle(
      new RunCancelled(
        run,
        workspace,
        orderedFor.spec().requester,
        RunAttempt.of(run, 2),
        false,
        false,
        new Date('2026-09-27T09:00:00.000Z'),
      ),
      anOutboxRecord(),
    );
    await named('runs.revoke-tokens-of-ended-attempt')?.handle(
      new RunSuspended(
        run,
        workspace,
        orderedFor.holdingTurn('task_1', 0).requester,
        RunnerId.of('runner_1'),
        new Date('2026-09-27T09:05:00.000Z'),
        RunAttempt.of(run, 3),
      ),
      anOutboxRecord(),
    );

    expect(named('runs.revoke-tokens-of-ended-run')?.kinds).toEqual([
      'run.ended',
      'run.exhausted',
      'run.cancelled',
    ]);
    expect(named('runs.revoke-tokens-of-ended-attempt')?.kinds).toEqual([
      'run.lease-expired',
      'run.suspended',
    ]);
    expect(revokeFor.mock.calls).toEqual([
      [WorkspaceId.of('ws_1'), RunId.of('run_1'), null],
      [WorkspaceId.of('ws_1'), RunId.of('run_1'), 3],
    ]);
    expect(named('runs.revoke-tokens-of-ended-run')?.callsOut).toBe(true);
    expect(named('runs.revoke-tokens-of-ended-attempt')?.callsOut).toBe(true);
  });

  it('tells Runners of the runner whose lease expired, the runner that suspended a run, and the runner a run no longer waits for', async () => {
    const runners = {
      runLeft: vi.fn(async () => {}),
      reservationDropped: vi.fn(async () => {}),
    };
    const subscribers = runsSubscribers(
      partial<Parameters<typeof runsSubscribers>[0]>({
        runners: partial<RunnerLeases>(runners),
      }),
    );
    const named = (name: string) =>
      subscribers.find((each) => each.name === name);
    const run = RunId.of('run_1');
    const workspace = WorkspaceId.of('ws_1');
    const runner = RunnerId.of('runner_1');
    const at = new Date('2026-09-27T09:00:00.000Z');

    await named('runs.release-runner-that-left-its-run')?.handle(
      new RunLeaseExpired(run, workspace, runner, at, RunAttempt.of(run, 1)),
      anOutboxRecord(),
    );
    await named('runs.release-runner-that-left-its-run')?.handle(
      new RunSuspended(
        run,
        workspace,
        orderedFor.holdingTurn('task_1', 0).requester,
        RunnerId.of('runner_2'),
        at,
        RunAttempt.of(run, 2),
      ),
      anOutboxRecord(),
    );
    await named('runs.release-reserved-runner')?.handle(
      new RunReservationDropped(run, workspace, runner),
      anOutboxRecord(),
    );

    expect(runners.runLeft).toHaveBeenCalledWith(runner, at);
    expect(runners.runLeft).toHaveBeenCalledWith(RunnerId.of('runner_2'), at);
    expect(runners.reservationDropped).toHaveBeenCalledWith('runner_1');
  });

  it('ends the sandbox lease of a run that ended, and only lets go of it for a run that comes back', async () => {
    const sandboxes = {
      runLeft: vi.fn(async () => {}),
      runEnded: vi.fn(async () => {}),
    };
    const subscribers = runsSubscribers(
      partial<Parameters<typeof runsSubscribers>[0]>({
        sandboxes: partial<SandboxLeases>(sandboxes),
      }),
    );
    const named = (name: string) =>
      subscribers.find((each) => each.name === name);
    const ended = named('runs.release-sandbox-of-ended-run');
    const left = named('runs.release-sandbox-of-left-run');
    const run = RunId.of('run_1');
    const workspace = WorkspaceId.of('ws_1');
    const at = new Date('2026-10-30T09:00:00.000Z');

    await left?.handle(
      new RunLeaseExpired(
        run,
        workspace,
        RunnerId.of('runner_1'),
        at,
        RunAttempt.of(run, 1),
      ),
      anOutboxRecord(),
    );
    await ended?.handle(
      new RunCancelled(
        run,
        workspace,
        orderedFor.spec().requester,
        RunAttempt.of(run, 2),
        false,
        false,
        new Date('2026-09-27T09:00:00.000Z'),
      ),
      anOutboxRecord(),
    );

    expect(ended?.kinds).toEqual([
      'run.ended',
      'run.exhausted',
      'run.cancelled',
    ]);
    expect(left?.kinds).toEqual(['run.lease-expired', 'run.suspended']);
    expect(sandboxes.runLeft.mock.calls).toEqual([[run]]);
    expect(sandboxes.runEnded.mock.calls).toEqual([[run]]);
  });
});
