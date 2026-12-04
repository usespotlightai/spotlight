import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import { RunReservationDropped } from '@runs/domain/events/run-reservation-dropped.event';
import { InvalidRunOrderError } from '@runs/domain/exceptions/invalid-run-order.error';
import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { StoreSource } from '@runs/domain/value-objects/store-source';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const noon = new Date('2026-08-23T12:00:00.000Z');

const EU = WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-eu'));

const US = WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-us'));

const ON_GPUS = RunnerPlacement.ofLabelGroups([['gpu']], null);

const ordered = (
  order: {
    storeFollows?: StoreSource | null;
    line?: LineId | null;
    restore?: WorkingCopyArchiveId | null;
    placement?: RunnerPlacement;
  } = {},
) => {
  const run = Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('dev'),
    ...orderedFor.holdingTurn('task_1'),
    line: LineId.of('line_1'),
    storeFollows: 'line',
    placement: ON_GPUS.keeping(EU),
    ...order,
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

describe('Run following the store of its line or workspace', () => {
  it('moves to the new store while queued, keeping its runners and the warm sandboxes of that store', () => {
    const moved = ordered().keepingWorkingCopiesIn(US);

    expect(moved.placement.equals(ON_GPUS.keeping(US))).toBe(true);
    expect(
      moved.lineFingerprint?.equals(
        WarmFingerprint.ofSetup({
          checkouts: [],
          placement: ON_GPUS.keeping(US),
        }),
      ),
    ).toBe(true);
    expect(moved.pullEvents()).toEqual([]);
  });

  it('stays as it is when the store did not change', () => {
    const run = ordered();

    expect(run.keepingWorkingCopiesIn(EU)).toBe(run);
  });

  it('lets go of the runner provisioned for the store it left', () => {
    const reserved = ordered().reservedFor(
      RunnerId.of('pooled_1'),
      PoolId.of('burst'),
      noon,
    );

    reserved.pullEvents();
    const moved = reserved.keepingWorkingCopiesIn(US);

    expect(moved.reservation).toBeNull();
    expect(moved.pullEvents()).toEqual([
      new RunReservationDropped(
        RunId.of('run_1'),
        WorkspaceId.of('ws_1'),
        RunnerId.of('pooled_1'),
      ),
    ]);
  });

  it('keeps its store once a runner claims it', () => {
    const claimed = ordered().claim(claimer(RunnerId.of('runner_1')), noon);

    expect(() => claimed.keepingWorkingCopiesIn(US)).toThrow(
      InvalidRunTransitionError,
    );
    expect(claimed.movesWithItsStore).toBe(false);
  });

  it('keeps the store it started in when it is back on the queue', () => {
    const by = RunnerId.of('runner_1');
    const started = ordered()
      .claim(claimer(by), noon)
      .startedIn(
        by,
        RunnerImage.of(`ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`),
        noon,
      );
    const requeued = started.expireLease(leaseEndOf(started));

    expect(requeued.state).toBe('queued');
    expect(requeued.movesWithItsStore).toBe(false);
    expect(() => requeued.keepingWorkingCopiesIn(US)).toThrow(
      InvalidRunTransitionError,
    );
  });

  it('still moves when a runner let it go before it started', () => {
    const by = RunnerId.of('runner_1');
    const unclaimed = ordered().claim(claimer(by), noon).unclaimedBy(by, noon);

    expect(unclaimed.movesWithItsStore).toBe(true);
  });

  it('keeps the store it was ordered with when it follows none', () => {
    const fixed = ordered({ storeFollows: null });

    expect(fixed.movesWithItsStore).toBe(false);
    expect(() => fixed.keepingWorkingCopiesIn(US)).toThrow(
      InvalidRunTransitionError,
    );
  });

  it('needs a store to move to', () => {
    expect(() =>
      ordered().keepingWorkingCopiesIn(WorkingCopyRequirement.any()),
    ).toThrow(InvalidRunTransitionError);
  });

  it('refuses an order whose store follows a line it does not name', () => {
    expect(() => ordered({ line: null })).toThrow(InvalidRunOrderError);
  });

  it('refuses an order that restores a fixed archive yet follows a store', () => {
    expect(() =>
      ordered({
        storeFollows: 'workspace',
        restore: WorkingCopyArchiveId.of('archive_1'),
      }),
    ).toThrow(InvalidRunOrderError);
  });

  it('refuses an order that follows a store yet keeps its working copy in any store', () => {
    expect(() =>
      ordered({
        storeFollows: 'workspace',
        placement: RunnerPlacement.anywhere(),
      }),
    ).toThrow(InvalidRunOrderError);
  });
});
