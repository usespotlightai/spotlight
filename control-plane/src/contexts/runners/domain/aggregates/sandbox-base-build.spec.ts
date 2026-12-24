import {
  aHost,
  aTrust,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import {
  GONE_RETENTION_MS,
  Sandbox,
} from '@runners/domain/aggregates/sandbox.aggregate';
import {
  DRAIN_POLICY,
  tokenHashOf,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { BaseBuildEndedError } from '@runners/domain/exceptions/base-build-ended.error';
import { InvalidBaseBuildError } from '@runners/domain/exceptions/invalid-base-build.error';
import {
  BASE_NAME_REUSE_MS,
  BaseBuildReport,
  BaseTimings,
} from '@runners/domain/value-objects/base-build.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxLease } from '@runners/domain/value-objects/sandbox-lease.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const STARTED_AT = new Date('2026-12-09T10:00:00.000Z');

const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);

const MINUTE = 60_000;

const HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');

const reporting = aHost({ at: STARTED_AT, id: HOST, sandboxes: ['sandbox_b'] });

const ofTrust = aHost({ through: aTrust(), at: STARTED_AT, id: HOST });

const STORE = WorkingCopyStoreName.of('s3://team-a');

const warmIn = (store: WorkingCopyStoreName) =>
  WarmPart.of({
    lineId: LineId.of('line_1'),
    placement: RunnerPlacement.of(['gpu']).keeping(
      WorkingCopyRequirement.in(store),
    ),
    checkouts: [{ path: 'widgets', setup: 'npm ci' }],
    fingerprint: 'fingerprint_1',
  });

const warmPart = warmIn(STORE);

const fitting = RunnerOffer.of(['gpu', 'linux']).keeping(STORE);

const requested = (warm: WarmPart = warmPart) =>
  Sandbox.orderBase({
    id: SandboxId.of('sandbox_b'),
    workspaceId: WorkspaceId.of('ws_1'),
    warm,
    name: SnapshotName.of('base-v1'),
    from: SnapshotName.of('base-v0'),
    store: STORE,
    requester: CredentialSource.ofId(PoolId.of('pool_1')),
    repositories: [Repository.of('acme/widgets')],
    at: STARTED_AT,
  });

const placed = (at: Date = STARTED_AT) =>
  requested().placeWarmOn(
    reporting,
    fitting,
    tokenHashOf('sandbox_b'),
    null,
    at,
  );

const stateOf = (sandbox: Sandbox) => ({
  id: sandbox.id,
  workspaceId: sandbox.workspaceId,
  key: sandbox.key,
  stage: sandbox.stage,
  leases: sandbox.leases,
  idleSince: sandbox.idleSince,
  hostMissedSince: sandbox.hostMissedSince,
  startedAt: sandbox.startedAt,
  base: sandbox.base,
  version: 0,
});

const timings = BaseTimings.of({
  open: 1_200,
  warm: 720_000,
  snapshot: 240_000,
  close: 2_000,
});

describe('a sandbox that builds a base', () => {
  it('starts only on a host of the pool or trust that ordered it', () => {
    expect(requested().warmFitsOn(reporting, fitting, STARTED_AT)).toBe(true);
    expect(requested().warmFitsOn(ofTrust, fitting, STARTED_AT)).toBe(false);
    expect(() =>
      requested().placeWarmOn(
        ofTrust,
        fitting,
        tokenHashOf('sandbox_b'),
        null,
        STARTED_AT,
      ),
    ).toThrow(InconsistentStateError);
    expect(placed().isOn(HOST)).toBe(true);
  });

  it('starts on no host that stops', () => {
    const stopping = aHost({ id: HOST, at: STARTED_AT, stopping: true });

    expect(requested().warmFitsOn(stopping, fitting, STARTED_AT)).toBe(false);
  });

  it('fetches the line’s repositories only once placed, and only while it builds', () => {
    expect(requested().fetchesForBaseAt(later(MINUTE))).toBe(false);
    expect(placed().fetchesForBaseAt(later(MINUTE))).toBe(true);
    expect(placed().fetchesForBaseAt(later(120 * MINUTE))).toBe(false);
    expect(
      placed()
        .endBase(BaseBuildReport.built(timings), HOST, later(MINUTE))
        .fetchesForBaseAt(later(2 * MINUTE)),
    ).toBe(false);
    expect(placed().lost(later(MINUTE)).fetchesForBaseAt(later(MINUTE))).toBe(
      false,
    );
  });

  it('never takes a run, so a queued run neither adopts nor drains it', () => {
    const sandbox = placed();
    const firstRun = {
      runId: RunId.of('run_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      key: SandboxKey.of('work/task-task_1'),
      line: LineId.of('line_1'),
      lineFingerprint: 'fingerprint_1',
    };

    expect(sandbox.takesFirstRunOn(reporting, later(1_000))).toBe(false);
    expect(sandbox.adoptFor(firstRun, reporting, later(1_000))).toBe(sandbox);
    expect(sandbox.drainedForQueuedRun(reporting, later(1_000))).toBe(sandbox);
  });

  it('records a built report with its timings, and drains', () => {
    const built = placed().endBase(
      BaseBuildReport.built(timings),
      HOST,
      later(MINUTE),
    );

    expect(built.base?.state).toBe('built');
    expect(built.base?.error).toBeNull();
    expect(built.base?.timings.toParts()).toEqual({
      open: 1_200,
      warm: 720_000,
      snapshot: 240_000,
      close: 2_000,
    });
    expect(built.current).toBe('draining');
    expect(built.base?.name.value).toBe('base-v1');
  });

  it('records a failed report with the host’s error', () => {
    const failed = placed().endBase(
      BaseBuildReport.failed(
        'The setup of widgets exited with code 1.',
        BaseTimings.of({ open: 1_000 }),
      ),
      HOST,
      later(2 * MINUTE),
    );

    expect(failed.base?.state).toBe('failed');
    expect(failed.base?.error).toBe('The setup of widgets exited with code 1.');
    expect(failed.current).toBe('draining');
  });

  it('ends a build that is still building as failed when the sandbox is lost', () => {
    const lost = placed().lost(later(MINUTE));

    expect(lost.base?.state).toBe('failed');
    expect(lost.base?.error).toBe(
      'The host lost the sandbox before it reported the build.',
    );
    expect(
      placed()
        .endBase(BaseBuildReport.built(timings), HOST, later(MINUTE))
        .drain()
        .lost(later(2 * MINUTE)).base?.state,
    ).toBe('built');
  });

  it('says that the store may hold the base only when the host went silent while it built', () => {
    const lost = 'The host lost the sandbox before it reported the build.';
    const at = later(5 * MINUTE);
    const without = aHost({ at, id: HOST });

    expect(placed().strandedOn(reporting, at).base?.error).toBe(
      `${lost} The store may already hold this base. Check the store, or choose another name.`,
    );
    expect(placed().droppedBy(HOST, at).base?.error).toBe(lost);
    expect(placed().unreportedOn(without, at).base?.error).toBe(lost);
    expect(placed().withoutHost(true, at).base?.error).toBe(lost);
  });

  it('takes a report only from the host it was placed on, once placed', () => {
    const other = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDF');

    expect(requested().takesBaseReportFrom(HOST)).toBe(false);
    expect(placed().takesBaseReportFrom(other)).toBe(false);
    expect(placed().takesBaseReportFrom(HOST)).toBe(true);
    expect(() =>
      placed().endBase(BaseBuildReport.built(timings), other, later(MINUTE)),
    ).toThrow(InconsistentStateError);
    expect(() =>
      requested().endBase(BaseBuildReport.built(timings), HOST, later(MINUTE)),
    ).toThrow(InconsistentStateError);
  });

  it('refuses a second report', () => {
    const built = placed().endBase(
      BaseBuildReport.built(timings),
      HOST,
      later(MINUTE),
    );

    expect(() =>
      built.endBase(BaseBuildReport.built(timings), HOST, later(2 * MINUTE)),
    ).toThrow(BaseBuildEndedError);
  });

  it('fails when no host takes it within 15 minutes, and is then lost', () => {
    const sandbox = requested();

    expect(sandbox.baseAt(later(14 * MINUTE))?.isBuilding).toBe(true);
    expect(sandbox.baseAt(later(15 * MINUTE))?.state).toBe('failed');
    expect(sandbox.warmFitsOn(reporting, fitting, later(14 * MINUTE))).toBe(
      true,
    );
    expect(sandbox.warmFitsOn(reporting, fitting, later(15 * MINUTE))).toBe(
      false,
    );

    const due = sandbox.drainedWhenDue(DRAIN_POLICY, later(16 * MINUTE));

    expect(due.current).toBe('gone');
    expect(due.base?.state).toBe('failed');
    expect(due.base?.error).toBe(
      'No host of the pool or trust took the build within 15 minutes. It needs an online host with a free slot that offers the label gpu.',
    );
  });

  it('fails when the host reports nothing within 2 hours of taking it, and drains', () => {
    const sandbox = placed();

    expect(
      sandbox.drainedWhenDue(DRAIN_POLICY, later(119 * MINUTE)).current,
    ).toBe('open');

    const due = sandbox.drainedWhenDue(DRAIN_POLICY, later(120 * MINUTE));

    expect(due.current).toBe('draining');
    expect(due.base?.error).toBe(
      'No host reported the build within 2 hours of taking it.',
    );
    expect(() =>
      due.endBase(BaseBuildReport.built(timings), HOST, later(121 * MINUTE)),
    ).toThrow(BaseBuildEndedError);
  });

  it('goes on when its host stops, which ends the build itself', () => {
    const sandbox = placed();

    expect(sandbox.drainedByStopOf(HOST)).toBe(sandbox);
  });

  it('is never warm for its line once gone', () => {
    expect(placed().lost(later(MINUTE)).lostWhileWarm).toBe(false);
  });

  it('never holds a key', () => {
    const sandbox = placed();

    expect(() =>
      Sandbox.rehydrate({
        ...stateOf(sandbox),
        key: SandboxKey.of('work/task-task_1'),
        stage: {
          kind: 'open',
          warm: null,
          retiring: false,
          placement: sandbox.placement,
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('is ordered only into the store its line keeps working copies in', () => {
    expect(() =>
      requested(warmIn(WorkingCopyStoreName.of('s3://team-b'))),
    ).toThrow(InvalidBaseBuildError);
    expect(requested().base?.state).toBe('building');
    expect(requested().base?.orderedAt).toEqual(STARTED_AT);
  });

  it('is taken when a host places it, and counts the report window from then', () => {
    const late = placed(later(10 * MINUTE));

    expect(requested().base?.claimedAt).toBeNull();
    expect(late.base?.claimedAt).toEqual(later(10 * MINUTE));
    expect(late.baseAt(later(129 * MINUTE))?.isBuilding).toBe(true);
    expect(late.baseAt(later(130 * MINUTE))?.state).toBe('failed');
  });

  it('drains once its build timed out, or is gone when no host took it, and stays as it is before', () => {
    const waiting = requested();
    const building = placed();
    const refused = waiting.endedWhenBaseTimedOut(later(15 * MINUTE));
    const drained = building.endedWhenBaseTimedOut(later(120 * MINUTE));

    expect(waiting.endedWhenBaseTimedOut(later(14 * MINUTE))).toBe(waiting);
    expect(building.endedWhenBaseTimedOut(later(119 * MINUTE))).toBe(building);
    expect([refused.current, refused.base?.state]).toEqual(['gone', 'failed']);
    expect([drained.current, drained.base?.state]).toEqual([
      'draining',
      'failed',
    ]);
  });

  it('refuses a report that comes after the build timed out', () => {
    expect(() =>
      placed().endBase(
        BaseBuildReport.built(timings),
        HOST,
        later(121 * MINUTE),
      ),
    ).toThrow(BaseBuildEndedError);
  });

  it('is never kept warm for runs, and its line’s demand never retires it', () => {
    const sandbox = requested();

    expect(sandbox.isWarm).toBe(true);
    expect(sandbox.keptForRuns).toBe(false);
    expect(sandbox.retireWarm()).toBe(sandbox);
    const onHost = placed();

    expect(onHost.keptForRuns).toBe(false);
    expect(onHost.retireWarm()).toBe(onHost);
  });

  it('rehydrates as it was saved', () => {
    const sandbox = placed();

    expect(Sandbox.rehydrate(stateOf(sandbox)).base?.claimedAt).toEqual(
      STARTED_AT,
    );
  });

  it('refuses a stored build with a lease, with no warm part while open, or in another store than its line', () => {
    const sandbox = placed();

    expect(() =>
      Sandbox.rehydrate({
        ...stateOf(sandbox),
        stage: {
          kind: 'open',
          warm: null,
          retiring: false,
          placement: sandbox.placement,
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Sandbox.rehydrate({
        ...stateOf(requested(warmIn(STORE))),
        stage: {
          kind: 'open',
          warm: warmIn(WorkingCopyStoreName.of('s3://team-b')),
          retiring: false,
          placement: null,
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Sandbox.rehydrate({
        ...stateOf(sandbox),
        leases: [
          SandboxLease.of(LeaseHolder.run(RunId.of('run_1')), STARTED_AT),
        ],
        idleSince: null,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('refuses a stored build that is gone and has a key or a run', () => {
    const { placement } = placed();
    const gone = {
      ...stateOf(placed()),
      stage: { kind: 'gone', at: later(MINUTE), warm: null, placement },
    } as const;
    const refusal = 'builds a base while it has a key, a run or an archive';

    expect(Sandbox.rehydrate(gone).current).toBe('gone');
    expect(() =>
      Sandbox.rehydrate({ ...gone, key: SandboxKey.of('work/task-task_1') }),
    ).toThrow(refusal);
    expect(() =>
      Sandbox.rehydrate({
        ...gone,
        leases: [
          SandboxLease.of(LeaseHolder.run(RunId.of('run_1')), STARTED_AT),
        ],
        idleSince: null,
      }),
    ).toThrow(refusal);
  });

  it('names the checkouts of the line, and where it keeps its working copies, when a build does not fit them', () => {
    const other = warmIn(WorkingCopyStoreName.of('s3://team-b'));
    const sandbox = requested();

    expect(() =>
      Sandbox.orderBase({
        id: SandboxId.of('sandbox_b'),
        workspaceId: WorkspaceId.of('ws_1'),
        warm: warmPart,
        name: SnapshotName.of('base-v1'),
        from: null,
        store: STORE,
        requester: CredentialSource.ofId(PoolId.of('pool_1')),
        repositories: [],
        at: STARTED_AT,
      }),
    ).toThrow('for each checkout of its line: widgets.');
    expect(() => requested(other)).toThrow(
      'the line keeps its working copies in s3://team-b.',
    );
    expect(() =>
      Sandbox.rehydrate({
        ...stateOf(sandbox),
        stage: { kind: 'open', warm: other, retiring: false, placement: null },
      }),
    ).toThrow('its line keeps working copies in s3://team-b');
  });

  it('refuses a stored build that a host took while it has no host, or that has a host that never took it', () => {
    const sandbox = requested();
    const onHost = placed();

    expect(() =>
      Sandbox.rehydrate({ ...stateOf(sandbox), base: onHost.base }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Sandbox.rehydrate({ ...stateOf(onHost), base: sandbox.base }),
    ).toThrow(InconsistentStateError);
  });

  describe('once gone', () => {
    const NAME = SnapshotName.of('base-v1');

    it('rehydrates a build that was built, drained and then lost', () => {
      const gone = placed()
        .endBase(BaseBuildReport.built(timings), HOST, later(MINUTE))
        .lost(later(2 * MINUTE));

      expect(gone.current).toBe('gone');
      expect(gone.warm).toBeNull();
      expect(Sandbox.rehydrate(stateOf(gone)).base?.state).toBe('built');
    });

    it('rehydrates a build that timed out after a host took it, drained and was then lost', () => {
      const gone = placed()
        .drainedWhenDue(DRAIN_POLICY, later(120 * MINUTE))
        .lost(later(121 * MINUTE));

      expect(gone.current).toBe('gone');
      expect(Sandbox.rehydrate(stateOf(gone)).base?.error).toBe(
        'No host reported the build within 2 hours of taking it.',
      );
    });

    it('holds its name for as long as its gone sandbox is kept', () => {
      const endedAt = later(MINUTE);
      const gone = placed()
        .endBase(BaseBuildReport.built(timings), HOST, endedAt)
        .lost(later(2 * MINUTE));
      const lastHeld = new Date(endedAt.getTime() + BASE_NAME_REUSE_MS - 1);

      expect(BASE_NAME_REUSE_MS).toBeLessThanOrEqual(GONE_RETENTION_MS);
      expect(gone.isExpiredAt(lastHeld)).toBe(false);
      expect(gone.base?.holdsNameAt(NAME, STORE, lastHeld)).toBe(true);
    });
  });

  it('refuses a stored build that a host took at another time than it started the sandbox', () => {
    const sandbox = placed();

    expect(() =>
      Sandbox.rehydrate({ ...stateOf(sandbox), startedAt: later(MINUTE) }),
    ).toThrow(InconsistentStateError);
  });

  it('refuses an order unless it fetches exactly one repository named for each checkout path, whatever the case', () => {
    const order = (repositories: readonly Repository[]) =>
      Sandbox.orderBase({
        id: SandboxId.of('sandbox_b'),
        workspaceId: WorkspaceId.of('ws_1'),
        warm: warmPart,
        name: SnapshotName.of('base-v1'),
        from: null,
        store: STORE,
        requester: CredentialSource.ofId(PoolId.of('pool_1')),
        repositories,
        at: STARTED_AT,
      });

    expect(() =>
      order([Repository.of('acme/widgets'), Repository.of('acme/api')]),
    ).toThrow(InvalidBaseBuildError);
    expect(() => order([])).toThrow(InvalidBaseBuildError);
    expect(() => order([Repository.of('acme/gadgets')])).toThrow(
      InvalidBaseBuildError,
    );
    expect(
      order([Repository.of('acme/Widgets')]).base?.repositories,
    ).toHaveLength(1);
    expect(
      order([Repository.of('acme/widgets')]).base?.repositories,
    ).toHaveLength(1);
  });

  it('refuses a stored build whose repositories are not named for the checkouts of its line', () => {
    const sandbox = requested();
    const twoCheckouts = WarmPart.of({
      lineId: LineId.of('line_1'),
      placement: warmPart.placement,
      checkouts: [
        { path: 'widgets', setup: 'npm ci' },
        { path: 'api', setup: null },
      ],
      fingerprint: 'fingerprint_2',
    });

    expect(() =>
      Sandbox.rehydrate({
        ...stateOf(sandbox),
        stage: {
          kind: 'open',
          warm: twoCheckouts,
          retiring: false,
          placement: null,
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Sandbox.rehydrate({
        ...stateOf(sandbox),
        stage: {
          kind: 'open',
          warm: WarmPart.of({
            lineId: LineId.of('line_1'),
            placement: warmPart.placement,
            checkouts: [{ path: 'gadgets', setup: null }],
            fingerprint: 'fingerprint_3',
          }),
          retiring: false,
          placement: null,
        },
      }),
    ).toThrow(InconsistentStateError);
  });
});
