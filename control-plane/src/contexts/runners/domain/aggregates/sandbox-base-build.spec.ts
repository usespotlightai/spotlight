import {
  aHost,
  aTrust,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  DRAIN_POLICY,
  tokenHashOf,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { BaseBuildEndedError } from '@runners/domain/exceptions/base-build-ended.error';
import {
  BaseBuild,
  BaseBuildReport,
  BaseTimings,
} from '@runners/domain/value-objects/base-build.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const STARTED_AT = new Date('2026-12-09T10:00:00.000Z');

const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);

const MINUTE = 60_000;

const HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');

const reporting = aHost({ at: STARTED_AT, id: HOST, sandboxes: ['sandbox_b'] });

const ofTrust = aHost({ through: aTrust(), at: STARTED_AT, id: HOST });

const fitting = RunnerOffer.of(['gpu', 'linux']);

const warmPart = WarmPart.of({
  lineId: LineId.of('line_1'),
  placement: RunnerPlacement.of(['gpu']),
  checkouts: [{ path: 'widgets', setup: 'npm ci' }],
  fingerprint: 'fingerprint_1',
});

const ordered = () =>
  BaseBuild.order({
    name: SnapshotName.of('base-v1'),
    from: SnapshotName.of('base-v0'),
    store: WorkingCopyStoreName.of('s3://team-a'),
    requester: CredentialSource.ofId(PoolId.of('pool_1')),
  });

const requested = () =>
  Sandbox.requestWarm({
    id: SandboxId.of('sandbox_b'),
    workspaceId: WorkspaceId.of('ws_1'),
    warm: warmPart,
    base: ordered(),
    at: STARTED_AT,
  });

const placed = () =>
  requested().placeWarmOn(
    reporting,
    fitting,
    tokenHashOf('sandbox_b'),
    STARTED_AT,
  );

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
        STARTED_AT,
      ),
    ).toThrow(InconsistentStateError);
    expect(placed().isOn(HOST)).toBe(true);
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

  it('is never warm for its line once gone', () => {
    expect(placed().lost(later(MINUTE)).lostWhileWarm).toBe(false);
  });

  it('never holds a key', () => {
    const sandbox = placed();

    expect(() =>
      Sandbox.rehydrate({
        id: sandbox.id,
        workspaceId: sandbox.workspaceId,
        key: SandboxKey.of('work/task-task_1'),
        stage: {
          kind: 'open',
          warm: null,
          retiring: false,
          placement: sandbox.placement,
        },
        leases: [],
        idleSince: sandbox.idleSince,
        startedAt: sandbox.startedAt,
        base: sandbox.base,
        version: 0,
      }),
    ).toThrow(InconsistentStateError);
  });
});
