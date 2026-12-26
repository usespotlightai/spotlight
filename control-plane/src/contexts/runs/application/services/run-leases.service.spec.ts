import { RunLeases } from '@runs/application/services/run-leases.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunLeaseExpired } from '@runs/domain/events/run-lease-expired.event';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import {
  entriesApart,
  FakeOutage,
} from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date('2026-09-17T12:00:00.000Z');
const LATER = new Date('2026-09-17T13:00:00.000Z');

const claimedBy = (id: string, runner: string, at = NOON) =>
  Run.enqueue({
    id: RunId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('dev'),
    ...orderedFor.spec(),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }),
  }).claim(claimer(RunnerId.of(runner)), at);

const leasing = (
  stored: Run[],
  conflicting: string[] = [],
  refused: string[] = [],
  down: string[] = [],
  unreadable: string[] = [],
) => {
  const saved: Run[] = [];
  const runs = partial<RunRepository>({
    expiredLeases: async (now: Date) =>
      stored.filter((each) => each.leaseExpired(now)),
    findById: async (id: RunId) => {
      if (unreadable.includes(id.value)) {
        throw new Error('the row cannot be read');
      }
      return stored.find((each) => each.id.equals(id)) ?? null;
    },
    claimedBy: async (runner: RunnerId) =>
      stored.filter((each) => each.wasClaimedBy(runner)),
    save: async (run: Run) => {
      if (conflicting.includes(run.id.value)) {
        throw new RunVersionConflictError(run.id.value);
      }
      if (refused.includes(run.id.value)) {
        throw new Error('the row is refused');
      }
      if (down.includes(run.id.value)) {
        throw new FakeOutage('the database is down');
      }
      saved.push(run);
    },
  });

  let now = LATER;
  const { apart, logged, reported } = entriesApart(() => now);
  const leases = new RunLeases(runs, apart);
  const sweep = (minutes = 0) => {
    now = new Date(LATER.getTime() + minutes * 60_000);

    return leases.expireLeases(now);
  };

  return { leases, sweep, saved, logged, reported };
};

describe('RunLeases', () => {
  it('puts a run whose lease expired back on the queue', async () => {
    const { leases, saved } = leasing([claimedBy('run_1', 'runner_1')]);

    const requeued = await leases.expireLeases(LATER);

    expect(requeued.map((each) => each.state)).toEqual(['queued']);
    expect(saved.map((each) => each.attempt.number)).toEqual([2]);
  });

  it('saves that the lease of the run on its runner expired, for the runner to be released', async () => {
    const { leases, saved } = leasing([claimedBy('run_1', 'runner_1')]);

    await leases.expireLeases(LATER);

    expect(saved[0]?.pullEvents()).toContainEqual(
      new RunLeaseExpired(
        RunId.of('run_1'),
        WorkspaceId.of('ws_1'),
        RunnerId.of('runner_1'),
        LATER,
        RunAttempt.of(RunId.of('run_1'), 1),
      ),
    );
  });

  it('leaves alone a run that changed while it was being requeued', async () => {
    const { leases, saved } = leasing(
      [claimedBy('run_1', 'runner_1'), claimedBy('run_2', 'runner_1')],
      ['run_1'],
    );

    const requeued = await leases.expireLeases(LATER);

    expect(requeued.map((each) => each.id.value)).toEqual(['run_2']);
    expect(saved.map((each) => each.id.value)).toEqual(['run_2']);
  });

  it('puts the others back on the queue when one cannot be read', async () => {
    const { leases, saved, logged } = leasing(
      [claimedBy('run_1', 'runner_1'), claimedBy('run_2', 'runner_1')],
      [],
      [],
      [],
      ['run_1'],
    );

    await leases.expireLeases(LATER);

    expect(saved.map((each) => each.id.value)).toEqual(['run_2']);
    expect(logged).toMatchObject([{ runId: 'run_1', workspaceId: 'ws_1' }]);
  });

  it('stops while the database is down, which is no failure of one run', async () => {
    const { leases, saved, logged, reported } = leasing(
      [claimedBy('run_1', 'runner_1'), claimedBy('run_2', 'runner_1')],
      [],
      [],
      ['run_1'],
    );

    await expect(leases.expireLeases(LATER)).rejects.toThrow(
      'the database is down',
    );
    expect([saved, logged, reported]).toEqual([[], [], []]);
  });

  it('tries a run that cannot be saved after a minute and then every 5, and reports it once', async () => {
    const { sweep, logged, reported } = leasing(
      [claimedBy('run_1', 'runner_1')],
      [],
      ['run_1'],
    );

    for (let minute = 0; minute <= 60; minute += 0.5) {
      await sweep(minute);
    }

    expect(logged).toHaveLength(13);
    expect(reported).toMatchObject([
      {
        about: {
          source: 'Expiring run leases',
          runId: 'run_1',
          workspaceId: 'ws_1',
        },
      },
    ]);
  });

  it('passes over a run that an outage stopped 5 times in a row, reports it, and requeues the others', async () => {
    const { sweep, saved, reported } = leasing(
      [claimedBy('run_1', 'runner_1'), claimedBy('run_2', 'runner_1')],
      [],
      [],
      ['run_1'],
    );

    for (let stop = 1; stop < 5; stop += 1) {
      await expect(sweep()).rejects.toThrow('the database is down');
    }
    await sweep();

    expect(saved.map((each) => each.id.value)).toEqual(['run_2']);
    expect(reported).toMatchObject([{ about: { runId: 'run_1' } }]);
  });

  it('requeues the other runs when one cannot be saved, and says which', async () => {
    const { leases, logged } = leasing(
      [claimedBy('run_1', 'runner_1'), claimedBy('run_2', 'runner_1')],
      [],
      ['run_1'],
    );

    const requeued = await leases.expireLeases(LATER);

    expect(requeued.map((each) => each.id.value)).toEqual(['run_2']);
    expect(logged).toMatchObject([{ runId: 'run_1', workspaceId: 'ws_1' }]);
  });
});
