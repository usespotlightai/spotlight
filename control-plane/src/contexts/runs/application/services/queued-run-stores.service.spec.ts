import type { WorkingCopyStoreSourcesPort } from '@runs/application/ports/working-copy-store-sources.port';
import { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { StoreSource } from '@runs/domain/value-objects/store-source';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const NOON = new Date('2026-08-23T12:00:00.000Z');

const LINE = LineId.of('line_1');

const storeOf = (name: string) =>
  WorkingCopyRequirement.in(WorkingCopyStoreName.of(name));

const queuedRun = (
  id: string,
  storeFollows: StoreSource | null,
  line: LineId | null = storeFollows === 'line' ? LINE : null,
): Run => {
  const run = Run.enqueue({
    id: RunId.of(id),
    workspaceId: WORKSPACE,
    harness: HarnessId.of('dev'),
    ...orderedFor.holdingTurn(id),
    line,
    storeFollows,
    placement: RunnerPlacement.anywhere().keeping(
      WorkingCopyRequirement.spotlight(),
    ),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }),
  });

  run.pullEvents();

  return run;
};

const following = (
  queued: readonly Run[],
  sources: Partial<WorkingCopyStoreSourcesPort>,
  repository: Partial<RunRepository> = {},
) => {
  const saved: Run[] = [];
  const asked = vi.fn((_: WorkspaceId, onLine: LineId | null) =>
    Promise.resolve(
      onLine
        ? queued.filter((each) => each.line?.equals(onLine) ?? false)
        : queued,
    ),
  );

  return {
    saved,
    asked,
    followed: new QueuedRunStores(
      partial<RunRepository>({
        queuedFollowingStores: asked,
        save: (run) => {
          saved.push(run);
          return Promise.resolve();
        },
        ...repository,
      }),
      partial<WorkingCopyStoreSourcesPort>(sources),
    ),
  };
};

describe('QueuedRunStores', () => {
  it('moves the queued runs of a line to the store the line names now', async () => {
    const ofLine = vi.fn(() => Promise.resolve(storeOf('pando-eu')));
    const { followed, saved, asked } = following(
      [queuedRun('run_1', 'line'), queuedRun('run_2', 'line')],
      { ofLine },
    );

    await followed.lineChanged(WORKSPACE, LINE);

    expect(asked).toHaveBeenCalledWith(WORKSPACE, LINE);
    expect(ofLine).toHaveBeenCalledTimes(1);
    expect(
      saved.map((each) => [each.id.value, each.placement.workingCopies]),
    ).toEqual([
      ['run_1', storeOf('pando-eu')],
      ['run_2', storeOf('pando-eu')],
    ]);
  });

  it('moves runs that follow the workspace, and runs on lines that take the workspace store, when the workspace store changes', async () => {
    const { followed, saved } = following(
      [queuedRun('run_1', 'workspace'), queuedRun('run_2', 'line')],
      {
        ofWorkspace: () => Promise.resolve(storeOf('pando-us')),
        ofLine: () => Promise.resolve(storeOf('pando-us')),
      },
    );

    await followed.workspaceChanged(WORKSPACE);

    expect(saved.map((each) => each.id.value)).toEqual(['run_1', 'run_2']);
  });

  it('moves the runs that never started, past one that started before and is back on the queue', async () => {
    const started = queuedRun('run_1', 'line');
    const by = RunnerId.of('runner_1');
    const claimed = started.claim(claimer(by), NOON);
    const ran = claimed.startedIn(
      by,
      RunnerImage.of(`ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`),
      NOON,
    );
    const { followed, saved } = following(
      [ran.expireLease(leaseEndOf(ran)), queuedRun('run_2', 'line')],
      { ofLine: () => Promise.resolve(storeOf('pando-eu')) },
    );

    await followed.lineChanged(WORKSPACE, LINE);

    expect(saved.map((each) => each.id.value)).toEqual(['run_2']);
  });

  it('saves nothing when the store did not change', async () => {
    const { followed, saved } = following([queuedRun('run_1', 'workspace')], {
      ofWorkspace: () => Promise.resolve(WorkingCopyRequirement.spotlight()),
    });

    await followed.workspaceChanged(WORKSPACE);

    expect(saved).toEqual([]);
  });

  it('leaves the runs of a line that is gone', async () => {
    const { followed, saved } = following([queuedRun('run_1', 'line')], {
      ofLine: () => Promise.resolve(null),
    });

    await followed.lineChanged(WORKSPACE, LINE);

    expect(saved).toEqual([]);
  });

  it('checks the store of a run it was just given, and of none that does not follow a store', async () => {
    const { followed, saved } = following([], {
      ofWorkspace: () => Promise.resolve(storeOf('pando-eu')),
    });
    const fixed = queuedRun('run_2', null);

    await followed.enqueued(queuedRun('run_1', 'workspace'));
    await followed.enqueued(fixed);

    expect(saved.map((each) => each.id.value)).toEqual(['run_1']);
  });

  it('tries once more on the run as it is now, in the store named now, when it changed meanwhile', async () => {
    const run = queuedRun('run_1', 'workspace');
    const saved: Run[] = [];
    const save = vi
      .fn<(run: Run) => Promise<void>>()
      .mockRejectedValueOnce(new RunVersionConflictError('run_1'))
      .mockImplementation((each) => {
        saved.push(each);
        return Promise.resolve();
      });
    const ofWorkspace = vi
      .fn<() => Promise<WorkingCopyRequirement>>()
      .mockResolvedValueOnce(storeOf('pando-eu'))
      .mockResolvedValue(storeOf('pando-us'));
    const { followed } = following(
      [run],
      { ofWorkspace },
      { save, findById: () => Promise.resolve(run) },
    );

    await followed.workspaceChanged(WORKSPACE);

    expect(save).toHaveBeenCalledTimes(2);
    expect(saved[0]?.placement.workingCopies).toEqual(storeOf('pando-us'));
  });

  it('leaves a run that a runner claimed meanwhile', async () => {
    const run = queuedRun('run_1', 'workspace');
    const save = vi.fn(() =>
      Promise.reject(new RunVersionConflictError('run_1')),
    );
    const { followed } = following(
      [run],
      { ofWorkspace: () => Promise.resolve(storeOf('pando-eu')) },
      {
        save,
        findById: () =>
          Promise.resolve(run.claim(claimer(RunnerId.of('runner_1')), NOON)),
      },
    );

    await followed.workspaceChanged(WORKSPACE);

    expect(save).toHaveBeenCalledTimes(1);
  });
});
