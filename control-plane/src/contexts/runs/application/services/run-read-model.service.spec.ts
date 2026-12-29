import type { RunFactsReaderPort } from '@runs/application/ports/run-facts-reader.port';
import { RunReadModel } from '@runs/application/services/run-read-model.service';
import { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import type { WorkingCopyArchive } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import {
  aCompletedArchive,
  anArchive,
} from '@runs/domain/aggregates/working-copy-archive.fake-spec';
import type { HarnessHoldRepository } from '@runs/domain/repositories/harness-hold.repository';
import { RestoredArchive } from '@runs/domain/value-objects/restored-archive.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { StartingPoint } from '@runs/domain/value-objects/starting-point.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const runOf = ({
  workspace = 'ws_1',
  startedFrom = null,
}: {
  workspace?: string;
  startedFrom?: string | null;
} = {}): Run =>
  partial<Run>({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of(workspace),
    startedFrom: nonEmpty(startedFrom)
      ? StartingPoint.of({
          archive: WorkingCopyArchiveId.of(startedFrom),
          checkouts: [],
          attempt: 1,
          at: new Date('2026-11-01T00:00:00.000Z'),
        })
      : null,
  });

const reading = ({
  run = runOf(),
  newest = null,
  archives = [],
}: {
  run?: Run | null;
  newest?: WorkingCopyArchive | null;
  archives?: readonly WorkingCopyArchive[];
}) =>
  new RunReadModel(
    partial<RunFactsReaderPort>({
      runs: async () => (run ? [run] : []),
      archives: async (ids: readonly WorkingCopyArchiveId[]) =>
        archives.filter((each) => ids.some((id) => id.equals(each.id))),
      newestArchiveOf: async () => newest,
    }),
    partial<HarnessHoldRepository>({ in: async () => [] }),
    partial<ClockPort>({ now: () => new Date('2026-11-01T00:00:00.000Z') }),
  );

const RUN = RunId.of('run_1');

describe('RunReadModel', () => {
  describe('the archive a run can be restored from', () => {
    it('is the newest archive the run stored', async () => {
      const model = reading({
        run: runOf({ startedFrom: 'archive_started' }),
        newest: aCompletedArchive({ id: 'archive_ended' }),
        archives: [aCompletedArchive({ id: 'archive_started' })],
      });

      await expect(model.restorableFor(RUN)).resolves.toBe('archive_ended');
    });

    it('is the archive the run started from when it stored none itself', async () => {
      const model = reading({
        run: runOf({ startedFrom: 'archive_started' }),
        archives: [aCompletedArchive({ id: 'archive_started' })],
      });

      await expect(model.restorableFor(RUN)).resolves.toBe('archive_started');
    });

    it('is none when the archive it started from was never completed', async () => {
      const model = reading({
        run: runOf({ startedFrom: 'archive_started' }),
        archives: [anArchive({ id: 'archive_started' })],
      });

      await expect(model.restorableFor(RUN)).resolves.toBeNull();
    });

    it('is none when the archives belong to another workspace', async () => {
      const model = reading({
        run: runOf({ workspace: 'ws_2', startedFrom: 'archive_started' }),
        newest: aCompletedArchive({ id: 'archive_ended' }),
        archives: [aCompletedArchive({ id: 'archive_started' })],
      });

      await expect(model.restorableFor(RUN)).resolves.toBeNull();
    });

    it('is none for a run it does not know', async () => {
      await expect(
        reading({ run: null }).restorableFor(RUN),
      ).resolves.toBeNull();
    });
  });
});

describe('RunReadModel.of', () => {
  const NOW = new Date('2026-11-01T00:00:00.000Z');
  const RUNNER = RunnerId.of('runner_1');
  const queued = (id: string): Run =>
    Run.enqueue({
      id: RunId.of(id),
      workspaceId: WorkspaceId.of('ws_1'),
      harness: HarnessId.of('dev'),
      ...orderedFor.holdingTurn('task_1', 1),
      spec: RunSpec.of({
        checkouts: [{ remote: 'spotlight:repository', path: 'api' }],
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the queue.',
        handover: { options: [], noteLimit: 0 },
        resume: {},
        startingPoint: true,
      }),
    });

  it('names the time-out a cancelled run waited to retry, as its end did, and no failure of one that never worked', async () => {
    const failureOf = async (run: Run) =>
      (await reading({ run }).of([run.id])).map((each) => each.failure);
    const waiting = queued('run_1')
      .claim(claimer(RUNNER), NOW)
      .timedOut(RUNNER, NOW);

    await expect(
      failureOf(waiting.cancel('The task moved on.', NOW).run),
    ).resolves.toEqual(['timed-out']);
    await expect(
      failureOf(queued('run_1').cancel('The task moved on.', NOW).run),
    ).resolves.toEqual([null]);
  });

  it('says a queued run waits for the usage limit on its harness to reset (R11-P3-4)', async () => {
    const hold = HarnessHold.placed({
      workspaceId: WorkspaceId.of('ws_1'),
      harness: HarnessId.of('dev'),
      cause: 'usage-limit',
      resetsAt: new Date('2026-11-01T02:20:00.000Z'),
      now: NOW,
    });
    const model = new RunReadModel(
      partial<RunFactsReaderPort>({
        runs: async () => [queued('run_held')],
        waits: async () => [],
        archives: async () => [],
      }),
      partial<HarnessHoldRepository>({ in: async () => [hold] }),
      partial<ClockPort>({ now: () => NOW }),
    );

    const [facts] = await model.of([RunId.of('run_held')]);

    expect(facts.waiting).toEqual({
      reason: 'usage-limit',
      quiet: null,
      image: null,
      since: NOW,
      until: new Date('2026-11-01T02:20:00.000Z'),
      harness: HarnessId.of('dev'),
    });
  });

  it('says that a hold keeps a harness until runs may start again, also after it let one run through to see', async () => {
    const reset = new Date(NOW.getTime() + 60_000);
    const over = new Date(reset.getTime() + 1000);
    const placed = HarnessHold.placed({
      workspaceId: WorkspaceId.of('ws_1'),
      harness: HarnessId.of('dev'),
      cause: 'usage-limit',
      resetsAt: reset,
      now: NOW,
    });
    const heldAt = (hold: HarnessHold, now: Date) =>
      new RunReadModel(
        partial<RunFactsReaderPort>({ runs: async () => [queued('run_held')] }),
        partial<HarnessHoldRepository>({ in: async () => [hold] }),
        partial<ClockPort>({ now: () => now }),
      ).heldFor([RunId.of('run_held')]);
    const tried = present(placed.letThrough(RunId.of('run_seen'), over, null));

    expect((await heldAt(placed, NOW)).get('run_held')).toEqual({
      cause: 'usage-limit',
      until: reset,
    });
    expect(await heldAt(placed, over)).toEqual(new Map());
    expect(tried.opensAt).not.toEqual(tried.until);
    expect((await heldAt(tried, over)).get('run_held')).toEqual({
      cause: 'usage-limit',
      until: tried.opensAt,
    });
  });

  it('names the harness of a queued run that no online host has', async () => {
    const run = queued('run_lacking');
    const model = new RunReadModel(
      partial<RunFactsReaderPort>({
        runs: async () => [run],
        waits: async () => [
          {
            runId: run.id,
            reason: 'harness-unavailable',
            quiet: null,
            image: null,
            since: NOW,
            queuedAt: run.queuedAt,
          },
        ],
        archives: async () => [],
      }),
      partial<HarnessHoldRepository>({ in: async () => [] }),
      partial<ClockPort>({ now: () => NOW }),
    );

    const [facts] = await model.of([run.id]);

    expect(facts.waiting).toEqual({
      reason: 'harness-unavailable',
      quiet: null,
      image: null,
      since: NOW,
      until: null,
      harness: HarnessId.of('dev'),
    });
  });

  it('reads the archives runs started from and the waits of queued runs one at a time, as one transaction’s client needs', async () => {
    const started = queued('run_started')
      .claim(claimer(RUNNER), NOW)
      .startsFrom(
        RunAttempt.of(RunId.of('run_started'), 1),
        RUNNER,
        {
          restored: RestoredArchive.of(
            WorkingCopyArchiveId.of('archive_1'),
            WorkspaceId.of('ws_1'),
            WorkingCopyKey.of('requester', 'subject-task_1'),
          ),
          checkouts: [CheckoutHead.of({ path: 'api', commit: 'a'.repeat(40) })],
        },
        NOW,
      );
    const runs = [started, queued('run_queued')];
    let reading = 0;
    let most = 0;
    const read = async <T>(value: T): Promise<T> => {
      reading += 1;
      most = Math.max(most, reading);
      await new Promise((resolve) => setTimeout(resolve, 0));
      reading -= 1;

      return value;
    };
    const model = new RunReadModel(
      partial<RunFactsReaderPort>({
        runs: async () => runs,
        archives: async () => read([]),
        waits: async () => read([]),
      }),
      partial<HarnessHoldRepository>({ in: async () => read([]) }),
      partial<ClockPort>({ now: () => NOW }),
    );

    const facts = await model.of(runs.map((each) => each.id));

    expect(facts).toHaveLength(2);
    expect(most).toBe(1);
  });
});
