import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import {
  aHost,
  aHostReport,
  aPullPool,
  aSandboxReport,
  aTrust,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  aSandbox,
  DRAIN_POLICY,
  EDITOR_LIMIT_MS,
  GRACE_MS,
  tokenHashOf,
  WARM_AGE_MS,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { SandboxBecameIdle } from '@runners/domain/events/sandbox-became-idle.event';
import { SandboxDrained } from '@runners/domain/events/sandbox-drained.event';
import { SandboxLost } from '@runners/domain/events/sandbox-lost.event';
import { SandboxRequested } from '@runners/domain/events/sandbox-requested.event';
import { UnknownHostError } from '@runners/domain/exceptions/unknown-host.error';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import {
  ARCHIVE_LEASE_MS,
  ATTACHED_LEASE_MS,
  SandboxLease,
} from '@runners/domain/value-objects/sandbox-lease.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const STARTED_AT = new Date('2026-10-30T10:00:00.000Z');

const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);

const NOW = later(1_000);

const HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');

const OTHER_HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDF');

const reporting = aHost({ at: STARTED_AT, id: HOST, sandboxes: ['sandbox_1'] });

const silent = aHost({ at: STARTED_AT, id: HOST });

const stopping = aHost({
  at: STARTED_AT,
  id: HOST,
  sandboxes: ['sandbox_1'],
  stopping: true,
});

const editor = (connection: string) => LeaseHolder.editor(connection);

const forward = (connection: string, port = 5173) =>
  LeaseHolder.forward(connection, { person: 'user_ada', port });

const started = () =>
  aSandbox({
    workspaceId: WorkspaceId.of('ws_1'),
    hostId: HOST,
    at: STARTED_AT,
  });

const withLeases = (leases: SandboxLease[], idleSince: Date | null) => {
  const sandbox = started();

  return Sandbox.rehydrate({
    id: sandbox.id,
    workspaceId: sandbox.workspaceId,
    key: sandbox.key,
    stage: sandbox.stage,
    leases,
    idleSince,
    hostMissedSince: sandbox.hostMissedSince,
    startedAt: sandbox.startedAt,
    base: sandbox.base,
    version: 0,
  });
};

describe('Sandbox', () => {
  it('starts for a run, held by that run, and is ready once its host reports it', () => {
    const sandbox = started();

    expect(sandbox.current).toBe('open');
    expect(sandbox.holdsRun(RunId.of('run_1'))).toBe(true);
    expect(sandbox.idleSince).toBeNull();
    expect(sandbox.statusOn(silent, NOW)).toBe('starting');
    expect(sandbox.statusOn(null, NOW)).toBe('starting');
    expect(sandbox.statusOn(reporting, NOW)).toBe('ready');
    expect(
      sandbox.isReadyOn(
        aHost({ at: STARTED_AT, id: OTHER_HOST, sandboxes: ['sandbox_1'] }),
        NOW,
      ),
    ).toBe(false);
  });

  it('is ready only while its host is online', () => {
    const sandbox = started();

    expect(sandbox.isReadyOn(reporting, later(89_999))).toBe(true);
    expect(sandbox.isReadyOn(reporting, later(90_000))).toBe(false);
    expect(sandbox.statusOn(reporting, later(90_000))).toBe('starting');
    expect(
      sandbox
        .releaseRun(RunId.of('run_1'), NOW)
        .takesRunOn(reporting, later(90_000)),
    ).toBe(false);
  });

  it('is lost when its host is silent past the online window, and kept while the host is online', () => {
    const sandbox = started();

    expect(sandbox.strandedOn(reporting, later(89_999))).toBe(sandbox);
    expect(sandbox.strandedOn(reporting, later(90_000)).current).toBe('gone');
    expect(
      sandbox.strandedOn(aHost({ at: STARTED_AT, id: OTHER_HOST }), NOW)
        .current,
    ).toBe('gone');
  });

  describe('on a host that Spotlight does not know', () => {
    const RUN = RunId.of('run_1');
    const archiving = () =>
      started().holdArchiveOf(RUN, 1, NOW).releaseRun(RUN, NOW);
    const missed = later(10_000);
    const after = (ms: number) => new Date(missed.getTime() + ms);

    it('has 90 seconds from the first time it was missed while a run works in it, whatever still reports', () => {
      const waiting = started().withoutHost(true, missed);

      expect(waiting.current).toBe('open');
      expect(waiting.hostMissedSince).toEqual(missed);
      expect(waiting.withoutHost(true, after(89_999))).toBe(waiting);
      expect(waiting.withoutHost(true, after(90_000)).current).toBe('gone');
    });

    it('has the same 90 seconds while its archive is saved, however often that is renewed', () => {
      let sandbox = archiving().withoutHost(true, missed);

      for (const ms of [30_000, 60_000, 89_999]) {
        sandbox = sandbox
          .renewArchiveOf(RUN, 1, after(ms))
          .withoutHost(true, after(ms));
        expect(sandbox.current).toBe('open');
      }
      expect(sandbox.withoutHost(true, after(90_000)).current).toBe('gone');
    });

    it('ends at once when no run and no live archive holds it, or when its pool or trust is deleted', () => {
      const editor = LeaseHolder.editor('editor_1');

      for (const sandbox of [
        started().releaseRun(RUN, NOW),
        started().holdAttached(editor, NOW).releaseRun(RUN, NOW),
        started().drain().releaseRun(RUN, NOW),
        started().withoutHost(true, missed).releaseRun(RUN, missed),
      ]) {
        expect(sandbox.withoutHost(true, missed).current).toBe('gone');
      }
      expect(archiving().withoutHost(true, later(10 * 60_000)).current).toBe(
        'gone',
      );
      for (const sandbox of [
        started(),
        archiving(),
        started().withoutHost(true, missed),
      ]) {
        expect(sandbox.withoutHost(false, after(1)).current).toBe('gone');
      }
    });

    it('starts a new 90 seconds when its host was back in between', () => {
      const back = aHost({ at: after(80_000), id: HOST });
      const waiting = started().withoutHost(true, missed);

      for (const found of [
        waiting.foundOn(back),
        waiting.strandedOn(back, after(80_000)),
      ]) {
        expect(found.hostMissedSince).toBeNull();
        const again = found.withoutHost(true, after(100_000));
        expect(again.withoutHost(true, after(189_999)).current).toBe('open');
        expect(again.withoutHost(true, after(190_000)).current).toBe('gone');
      }
      expect(
        waiting.foundOn(aHost({ at: NOW, id: OTHER_HOST })).hostMissedSince,
      ).toEqual(missed);
      const known = started();
      expect(known.foundOn(back)).toBe(known);
    });

    it('does not count the host of another workspace as its own, though that has the same id', () => {
      const elsewhere = RunnerHost.fromHeartbeat({
        id: HOST,
        workspaceId: WorkspaceId.of('ws_2'),
        source: reporting.source,
        bootId: reporting.bootId,
        report: aHostReport(),
        sandboxes: aSandboxReport(['sandbox_1']),
        at: after(1_000),
      });
      const waiting = started().withoutHost(true, missed);

      expect(waiting.foundOn(elsewhere)).toBe(waiting);
      expect(started().isLiveOn(elsewhere, after(1_000))).toBe(false);
      expect(started().strandedOn(elsewhere, after(1_000)).current).toBe(
        'gone',
      );
    });

    it('cannot have missed its host before one started it or once it is gone', () => {
      const requested = Sandbox.request({
        id: SandboxId.of('sandbox_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        key: SandboxKey.of('task-task_1'),
        at: STARTED_AT,
      });

      for (const sandbox of [requested, started().droppedBy(HOST, NOW)]) {
        expect(() =>
          Sandbox.rehydrate({
            id: sandbox.id,
            workspaceId: sandbox.workspaceId,
            key: sandbox.key,
            stage: sandbox.stage,
            leases: sandbox.leases,
            idleSince: sandbox.idleSince,
            hostMissedSince: missed,
            startedAt: sandbox.startedAt,
            base: sandbox.base,
            version: 0,
          }),
        ).toThrow(InconsistentStateError);
      }
    });

    it('is left alone before a host starts it and once it is gone, and then has no such time', () => {
      const requested = Sandbox.request({
        id: SandboxId.of('sandbox_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        key: SandboxKey.of('task-task_1'),
        at: STARTED_AT,
      });
      const gone = started()
        .withoutHost(true, missed)
        .withoutHost(true, after(90_000));

      expect(requested.withoutHost(false, missed)).toBe(requested);
      expect(gone.withoutHost(false, after(100_000))).toBe(gone);
      expect(gone.hostMissedSince).toBeNull();
    });
  });

  it('is lost in the same way when its host signs off as when Spotlight does not know the host any more', () => {
    for (const sandbox of [
      started(),
      started().releaseRun(RunId.of('run_1'), NOW),
      started().drain(),
    ]) {
      sandbox.pullEvents();
      const signedOff = sandbox.droppedBy(HOST, NOW);
      const unknown = sandbox.withoutHost(false, NOW);

      expect(signedOff.stage).toEqual(unknown.stage);
      expect(signedOff.lostWhileWarm).toBe(false);
      const events = signedOff.pullEvents();
      expect(events.map(({ kind }) => kind)).toEqual(['sandbox.lost']);
      expect(events).toEqual(unknown.pullEvents());
    }
  });

  it('drains for a run that starts a new sandbox of its key, and leaves a closed one alone', () => {
    expect(started().replacedForRun().current).toBe('draining');

    const drained = started().drain();

    expect(drained.replacedForRun()).toBe(drained);
  });

  it('starts on no host of another workspace', () => {
    expect(() =>
      Sandbox.startForRun({
        id: SandboxId.of('sandbox_1'),
        workspaceId: WorkspaceId.of('ws_2'),
        key: null,
        host: reporting,
        tokenHash: tokenHashOf('token'),
        workingCopies: null,
        runId: RunId.of('run_1'),
        at: STARTED_AT,
      }),
    ).toThrow(UnknownHostError);
  });

  it('keeps the pool or trust of the host it started on', () => {
    expect(started().source?.poolId?.value).toBe('pool_1');

    const trust = aTrust();
    const onTrust = aSandbox({
      workspaceId: WorkspaceId.of('ws_1'),
      hostId: HOST,
      source: CredentialSource.ofId(trust.id),
      at: STARTED_AT,
    });

    expect(onTrust.source?.trustId?.equals(trust.id)).toBe(true);
    expect(onTrust.source?.poolId).toBeNull();
  });

  it('stays held by the next attempt of a run when it hears late that the attempt before left', () => {
    const run = RunId.of('run_1');
    const held = started()
      .releaseRun(run, later(1_000))
      .holdRun(run, later(2_000), 2);

    expect(held.releaseRun(run, later(5_000), 1)).toBe(held);
    expect(held.releaseRun(run, later(5_000), 2).idleSince).toEqual(
      later(5_000),
    );
    expect(held.releaseRun(run, later(5_000), 3).isIdle).toBe(true);
  });

  it('goes free at any word that an attempt of its run left when it does not know which attempt holds it', () => {
    const run = RunId.of('run_1');

    expect(started().releaseRun(run, later(5_000), 1).isIdle).toBe(true);
  });

  it('is held by the later attempt when its run holds it already', () => {
    const run = RunId.of('run_1');
    const held = started().holdRun(run, later(1_000), 2);

    expect(held.leases).toEqual([
      SandboxLease.of(LeaseHolder.run(run), later(1_000), 2),
    ]);
    expect(held.holdRun(run, later(2_000), 2)).toBe(held);
  });

  it('is kept from another run only while a run works in it on a host that is online', () => {
    const run = RunId.of('run_1');
    const other = RunId.of('run_2');
    const edited = started()
      .releaseRun(run, NOW)
      .holdAttached(LeaseHolder.editor('conn_1'), NOW);
    const archived = started().holdArchiveOf(run, 1, NOW).releaseRun(run, NOW);

    expect(started().isKeptFrom(other, reporting, NOW)).toBe(true);
    expect(started().isKeptFrom(run, reporting, NOW)).toBe(false);
    expect(started().isKeptFrom(other, reporting, later(90_000))).toBe(false);
    expect(started().isKeptFrom(other, null, NOW)).toBe(false);
    expect(edited.isKeptFrom(other, reporting, NOW)).toBe(false);
    expect(archived.isKeptFrom(other, reporting, NOW)).toBe(false);
  });

  it('becomes idle when its run lets go of it, and ignores a run that does not hold it', () => {
    const sandbox = started();

    expect(sandbox.releaseRun(RunId.of('run_2'), later(1_000))).toBe(sandbox);

    const released = sandbox.releaseRun(RunId.of('run_1'), later(1_000));

    expect(released.holdsRun(RunId.of('run_1'))).toBe(false);
    expect(released.leases).toEqual([]);
    expect(released.idleSince).toEqual(later(1_000));
  });

  it('drains when the run that retires it holds its last lease, and ignores a run that does not hold it', () => {
    const sandbox = started();

    expect(sandbox.retireRun(RunId.of('run_2'), later(1_000))).toBe(sandbox);

    const retired = sandbox.retireRun(RunId.of('run_1'), later(1_000));

    expect(retired.current).toBe('draining');
    expect(retired.statusOn(reporting, NOW)).toBe('draining');
    expect(retired.keptBy(reporting, NOW)).toBe(false);
    expect(retired.leases).toEqual([]);
  });

  it('stays ready when a run retires it while another run holds it', () => {
    const shared = started().holdRun(RunId.of('run_2'), later(500));

    expect(
      shared
        .retireRun(RunId.of('run_1'), later(1_000))
        .statusOn(reporting, NOW),
    ).toBe('ready');
  });

  it('stays ready when a run retires it while an editor holds it', () => {
    const edited = started().holdAttached(editor('conn_1'), later(500));

    expect(
      edited
        .retireRun(RunId.of('run_1'), later(1_000))
        .statusOn(reporting, NOW),
    ).toBe('ready');
  });

  it.each([
    ['editor', editor('conn_1')],
    ['port forward', forward('fwd_1')],
  ])(
    'drains when a run retires it once the lease of its %s ran out, swept or not',
    (_kind, holder) => {
      const run = RunId.of('run_1');
      const attached = started().holdAttached(holder, later(500));
      const ranOut = later(500 + ATTACHED_LEASE_MS);

      expect(
        attached.retireRun(run, later(500 + ATTACHED_LEASE_MS - 1)).current,
      ).toBe('open');
      expect(attached.retireRun(run, ranOut).current).toBe('draining');
      expect(
        attached.withoutExpiredLeases(ranOut).retireRun(run, ranOut).current,
      ).toBe('draining');
    },
  );

  it('takes the next run on its host once ready and idle, and holds it', () => {
    const idle = started().releaseRun(RunId.of('run_1'), later(1_000));

    expect(idle.takesRunOn(reporting, NOW)).toBe(true);
    expect(
      idle.takesRunOn(
        aHost({ at: STARTED_AT, id: OTHER_HOST, sandboxes: ['sandbox_1'] }),
        NOW,
      ),
    ).toBe(false);
    expect(idle.takesRunOn(silent, NOW)).toBe(false);
    expect(started().takesRunOn(reporting, NOW)).toBe(false);
    expect(idle.drain().takesRunOn(reporting, NOW)).toBe(false);

    const held = idle.holdRun(RunId.of('run_2'), later(2_000));

    expect(held.holdsRun(RunId.of('run_2'))).toBe(true);
    expect(held.idleSince).toBeNull();
    expect(held.takesRunOn(reporting, NOW)).toBe(false);
    expect(held.holdRun(RunId.of('run_2'), later(3_000))).toBe(held);
  });

  it('takes the run of its own key and workspace only, on the host that reports it', () => {
    const idle = started().releaseRun(RunId.of('run_1'), later(1_000));
    const run = {
      runId: RunId.of('run_2'),
      workspaceId: WorkspaceId.of('ws_1'),
      key: SandboxKey.of('task-task_1'),
    };

    expect(
      idle.holdRunFor(run, reporting, later(2_000)).holdsRun(run.runId),
    ).toBe(true);
    expect(idle.holdRunFor(run, silent, later(2_000))).toBe(idle);
    expect(
      idle.holdRunFor(
        { ...run, key: SandboxKey.of('task-task_2') },
        reporting,
        later(2_000),
      ),
    ).toBe(idle);
    expect(
      idle.holdRunFor(
        { ...run, workspaceId: WorkspaceId.of('ws_2') },
        reporting,
        later(2_000),
      ),
    ).toBe(idle);
  });

  it('takes no run once it drains', () => {
    const draining = started()
      .releaseRun(RunId.of('run_1'), later(1_000))
      .drain();

    expect(() => draining.holdRun(RunId.of('run_2'), later(2_000))).toThrow(
      'cannot take run run_2',
    );
  });

  it('drains once it holds no lease for the grace, and not before', () => {
    const idle = started().releaseRun(RunId.of('run_1'), later(0));

    expect(idle.drainDue(DRAIN_POLICY, later(GRACE_MS - 1))).toBe(false);
    expect(idle.drainedWhenDue(DRAIN_POLICY, later(GRACE_MS - 1))).toBe(idle);
    expect(idle.drainedWhenDue(DRAIN_POLICY, later(GRACE_MS)).current).toBe(
      'draining',
    );
  });

  it('is kept by its host while open, and given up when idle on a host that stops, but not while a run holds it', () => {
    const held = started();
    const idle = held.releaseRun(RunId.of('run_1'), later(0));

    expect(held.keptBy(reporting, NOW)).toBe(true);
    expect(idle.keptBy(reporting, NOW)).toBe(true);
    expect(held.keptBy(stopping, NOW)).toBe(true);
    expect(idle.keptBy(stopping, NOW)).toBe(false);
    expect(idle.takesRunOn(stopping, NOW)).toBe(false);
    expect(idle.keptBy(aHost({ at: STARTED_AT, id: OTHER_HOST }), NOW)).toBe(
      false,
    );
  });

  it('never drains while a run holds it', () => {
    const held = started();

    expect(held.drainDue(DRAIN_POLICY, later(EDITOR_LIMIT_MS * 2))).toBe(false);
  });

  it('drains when only editors held it past the editor limit after its last run', () => {
    const edited = withLeases(
      [SandboxLease.of(editor('person_1'), later(0))],
      later(0),
    );

    expect(edited.drainDue(DRAIN_POLICY, later(GRACE_MS))).toBe(false);
    expect(edited.drainDue(DRAIN_POLICY, later(EDITOR_LIMIT_MS - 1))).toBe(
      false,
    );
    expect(edited.drainDue(DRAIN_POLICY, later(EDITOR_LIMIT_MS))).toBe(true);
  });

  it('does not drain twice and is never drained once gone', () => {
    const draining = started().drain();

    expect(draining.current).toBe('draining');
    expect(draining.drain()).toBe(draining);
    expect(draining.lost(later(1)).drain().current).toBe('gone');
  });

  it('is gone once the host it is on stops reporting it, and ignores another host', () => {
    const gone = started().droppedBy(HOST, later(1_000));

    expect(gone.current).toBe('gone');
    expect(gone.goneAt).toEqual(later(1_000));
    expect(gone.isLive).toBe(false);
    expect(started().drain().droppedBy(HOST, later(1)).current).toBe('gone');
    expect(started().droppedBy(OTHER_HOST, later(1)).current).toBe('open');
  });

  it('gives a sandbox a minute to appear in its host’s report before it counts as gone', () => {
    expect(started().unreportedOn(silent, later(59_999)).current).toBe('open');
    expect(started().unreportedOn(silent, later(60_000)).current).toBe('gone');
    expect(started().unreportedOn(reporting, later(60_000)).current).toBe(
      'open',
    );
    expect(
      started().unreportedOn(
        aHost({ at: STARTED_AT, id: OTHER_HOST }),
        later(60_000),
      ).current,
    ).toBe('open');
  });

  it('is gone when its host goes silent, whatever its state', () => {
    expect(started().lost(later(1)).current).toBe('gone');
    expect(started().drain().lost(later(1)).current).toBe('gone');
  });

  it('is purged once it has been gone for a day, not before', () => {
    const gone = started().lost(later(1_000));
    const aDayOn = later(1_000 + 24 * 60 * 60_000);

    expect(gone.isExpiredAt(aDayOn)).toBe(true);
    expect(gone.isExpiredAt(new Date(aDayOn.getTime() - 1))).toBe(false);
    expect(started().isExpiredAt(aDayOn)).toBe(false);
  });

  describe('a sandbox lost while a run still holds it', () => {
    const run = RunId.of('run_1');
    const stored = (
      sandbox: Sandbox,
      changes: { leases?: SandboxLease[]; idleSince?: Date | null } = {},
    ) =>
      Sandbox.rehydrate({
        id: sandbox.id,
        workspaceId: sandbox.workspaceId,
        key: sandbox.key,
        stage: sandbox.stage,
        leases: [...(changes.leases ?? sandbox.leases)],
        idleSince:
          changes.idleSince === undefined
            ? sandbox.idleSince
            : changes.idleSince,
        hostMissedSince: sandbox.hostMissedSince,
        startedAt: sandbox.startedAt,
        base: sandbox.base,
        version: sandbox.version,
      });
    const lostHeld = () =>
      started().replacedForRun().droppedBy(HOST, later(10_000));

    it('keeps the run’s lease, is not idle, and can be stored and loaded', () => {
      const gone = lostHeld();

      expect(gone.current).toBe('gone');
      expect(gone.holdsRun(run)).toBe(true);
      expect(gone.idleSince).toBeNull();
      expect(stored(gone).holdsRun(run)).toBe(true);
    });

    it('turns idle when that run lets go of it after it is gone', () => {
      const released = lostHeld().releaseRun(run, later(11_000));

      expect(released.leases).toEqual([]);
      expect(released.idleSince).toEqual(later(11_000));
      expect(stored(released).current).toBe('gone');
    });

    it('cannot be loaded once its leases are cleared without making it idle', () => {
      expect(() => stored(lostHeld(), { leases: [] })).toThrow(
        InconsistentStateError,
      );
    });
  });

  it('cannot be idle while a run holds it', () => {
    expect(() =>
      withLeases(
        [SandboxLease.of(LeaseHolder.run(RunId.of('run_1')), later(0))],
        later(0),
      ),
    ).toThrow(InconsistentStateError);
    expect(() => withLeases([], null)).toThrow(InconsistentStateError);
  });

  it('is refused when it is stored with an impossible version, or held by a run while no host started it', () => {
    const sandbox = started();
    const stored: Parameters<typeof Sandbox.rehydrate>[0] = {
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
    };

    expect(Sandbox.rehydrate(stored).version).toBe(0);
    expect(() => Sandbox.rehydrate({ ...stored, version: -1 })).toThrow(
      'has an impossible version (-1)',
    );
    expect(() => Sandbox.rehydrate({ ...stored, version: 0.5 })).toThrow(
      'has an impossible version (0.5)',
    );
    expect(() =>
      Sandbox.rehydrate({
        ...stored,
        stage: { kind: 'open', warm: null, retiring: false, placement: null },
      }),
    ).toThrow('while no host started it');
  });

  describe('kept for a follow-up', () => {
    const RUN = RunId.of('run_1');

    const idle = () => started().releaseRun(RUN, later(1_000));

    it('drains for a queued run while no run and no editor holds it', () => {
      expect(idle().waitsForFollowUpOn(reporting, NOW)).toBe(true);
      expect(idle().drainedForQueuedRun(reporting, NOW).current).toBe(
        'draining',
      );
    });

    it('stays for a run, an editor, or a host that does not report it', () => {
      const held = started();
      const edited = idle().holdAttached(editor('conn_1'), NOW);

      expect(held.drainedForQueuedRun(reporting, NOW)).toBe(held);
      expect(edited.drainedForQueuedRun(reporting, NOW)).toBe(edited);
      expect(idle().drainedForQueuedRun(silent, NOW).current).toBe('open');
    });
  });

  describe('retired when its work is finished', () => {
    const RUN = RunId.of('run_1');

    const idle = () => started().releaseRun(RUN, later(1_000));

    it('drains at once when no run or editor holds it', () => {
      const retired = idle().retire(later(2_000));

      expect(retired.current).toBe('draining');
      expect(retired.isRetiring).toBe(false);
      expect(retired.keptBy(reporting, NOW)).toBe(false);
    });

    it('waits for the run that holds it, then drains when the run lets go', () => {
      const retiring = started().retire(later(500));

      expect(retiring.current).toBe('open');
      expect(retiring.isRetiring).toBe(true);
      expect(started().keepsServers).toBe(true);
      expect(retiring.keepsServers).toBe(false);
      expect(retiring.retire(later(600))).toBe(retiring);

      const released = retiring.releaseRun(RUN, later(1_000));

      expect(released.current).toBe('draining');
      expect(released.leases).toEqual([]);
    });

    it('drains while it keeps the archive of the run that let go', () => {
      const released = started()
        .holdArchiveOf(RUN, 1, later(500))
        .retire(later(600))
        .releaseRun(RUN, later(1_000));

      expect(released.current).toBe('draining');
      expect(released.keptBy(reporting, later(1_000))).toBe(true);
    });

    it('waits for its editors, and drains when the last one leaves or its lease expires', () => {
      const edited = idle()
        .holdAttached(editor('conn_1'), later(1_500))
        .holdAttached(editor('conn_2'), later(1_500))
        .retire(later(2_000));

      expect(edited.current).toBe('open');

      const oneLeft = edited.releaseAttached(editor('conn_1'), later(3_000));

      expect(oneLeft.current).toBe('open');
      expect(
        oneLeft.releaseAttached(editor('conn_2'), later(4_000)).current,
      ).toBe('draining');
      expect(
        edited.withoutExpiredLeases(later(1_500 + ATTACHED_LEASE_MS)).current,
      ).toBe('draining');
    });

    it('stops retiring when a new run takes it', () => {
      const reopened = idle()
        .holdAttached(editor('conn_1'), later(1_500))
        .retire(later(2_000))
        .holdRun(RunId.of('run_2'), later(3_000));

      expect(reopened.isRetiring).toBe(false);

      const released = reopened
        .releaseAttached(editor('conn_1'), later(4_000))
        .releaseRun(RunId.of('run_2'), later(5_000));

      expect(released.current).toBe('open');
      expect(released.idleSince).toEqual(later(5_000));
    });

    it('stays open when its work goes on before its run or its editors let go, and keeps servers again', () => {
      const goesOn = started().retire(later(500)).stayOpen();

      expect(goesOn.isRetiring).toBe(false);
      expect(goesOn.keepsServers).toBe(true);
      expect(goesOn.releaseRun(RUN, later(1_000)).current).toBe('open');

      const edited = idle()
        .holdAttached(editor('conn_1'), later(1_500))
        .retire(later(2_000))
        .stayOpen()
        .releaseAttached(editor('conn_1'), later(3_000));

      expect(edited.current).toBe('open');
      expect(edited.idleSince).toEqual(later(3_000));
    });

    it('never opens again once it drains or is gone, and changes nothing while it does not retire', () => {
      const draining = idle().retire(later(2_000));
      const gone = started().retire(later(500)).lost(later(2_000));
      const open = started();

      expect(draining.stayOpen()).toBe(draining);
      expect(gone.stayOpen()).toBe(gone);
      expect(open.stayOpen()).toBe(open);
    });

    it('is lost when it waits for a host and nothing holds it', () => {
      const requested = Sandbox.request({
        id: SandboxId.of('sandbox_r'),
        workspaceId: WorkspaceId.of('ws_1'),
        key: SandboxKey.of('task-task_1'),
        at: STARTED_AT,
      });

      const retired = requested.retire(later(1_000));

      expect(retired.current).toBe('gone');
      expect(retired.goneAt).toEqual(later(1_000));
    });

    it('leaves a sandbox with no key, a draining or a gone one as it is', () => {
      const keyless = aSandbox({
        workspaceId: WorkspaceId.of('ws_1'),
        hostId: HOST,
        key: null,
        at: STARTED_AT,
      });
      const draining = idle().drain();
      const gone = idle().lost(later(2_000));

      expect(keyless.retire(later(2_000))).toBe(keyless);
      expect(draining.retire(later(2_000))).toBe(draining);
      expect(gone.retire(later(2_000))).toBe(gone);
    });

    it('cannot retire with no key', () => {
      const sandbox = idle();
      const state = {
        id: sandbox.id,
        workspaceId: sandbox.workspaceId,
        key: sandbox.key,
        stage: {
          kind: 'open' as const,
          warm: null,
          retiring: true,
          placement: sandbox.placement,
        },
        leases: sandbox.leases,
        idleSince: sandbox.idleSince,
        hostMissedSince: sandbox.hostMissedSince,
        startedAt: sandbox.startedAt,
        base: sandbox.base,
        version: 0,
      };

      expect(Sandbox.rehydrate(state).isRetiring).toBe(true);
      expect(() => Sandbox.rehydrate({ ...state, key: null })).toThrow(
        InconsistentStateError,
      );
    });
  });

  describe('requested with no run', () => {
    const requested = () =>
      Sandbox.request({
        id: SandboxId.of('sandbox_r'),
        workspaceId: WorkspaceId.of('ws_1'),
        key: SandboxKey.of('task-task_1'),
        at: STARTED_AT,
      });

    it('waits on no host, held by nothing and idle from the request', () => {
      const sandbox = requested();

      expect(sandbox.current).toBe('open');
      expect(sandbox.statusOn(null, NOW)).toBe('starting');
      expect(sandbox.isRequested).toBe(true);
      expect(sandbox.hostId).toBeNull();
      expect(sandbox.source).toBeNull();
      expect(sandbox.tokenHash).toBeNull();
      expect(sandbox.leases).toEqual([]);
      expect(sandbox.idleSince).toEqual(STARTED_AT);
      expect(
        sandbox.takesRunOn(
          aHost({ at: STARTED_AT, id: HOST, sandboxes: ['sandbox_r'] }),
          NOW,
        ),
      ).toBe(false);
    });

    it('keeps the store and base its host opens the working copy with', () => {
      const store = WorkingCopyStore.of({
        store: 's3://team-a',
        base: 'base-v1',
      });
      const placed = requested().placeOn(
        aHost({ at: STARTED_AT, id: HOST }),
        tokenHashOf('token'),
        store,
        later(5_000),
      );

      expect(placed.workingCopies?.equals(store)).toBe(true);
      expect(requested().workingCopies).toBeNull();
    });

    it('starts on the host that claims it and becomes idle from then', () => {
      const pool = CredentialSource.ofId(aPullPool().id);
      const host = aHost({ at: STARTED_AT, id: HOST });
      const placed = requested().placeOn(
        host,
        tokenHashOf('token'),
        null,
        later(5_000),
      );

      expect(placed.isRequested).toBe(false);
      expect(placed.hostId?.equals(HOST)).toBe(true);
      expect(placed.source?.equals(pool)).toBe(true);
      expect(placed.startedAt).toEqual(later(5_000));
      expect(placed.idleSince).toEqual(later(5_000));
      expect(
        placed.takesRunOn(
          aHost({ at: STARTED_AT, id: HOST, sandboxes: ['sandbox_r'] }),
          NOW,
        ),
      ).toBe(true);
      expect(() =>
        placed.placeOn(host, tokenHashOf('token'), null, later(6_000)),
      ).toThrow(InconsistentStateError);
    });

    it('starts on no host of another workspace', () => {
      const elsewhere = Sandbox.request({
        id: SandboxId.of('sandbox_r'),
        workspaceId: WorkspaceId.of('ws_2'),
        key: SandboxKey.of('task-task_1'),
        at: STARTED_AT,
      });

      expect(() =>
        elsewhere.placeOn(
          aHost({ at: STARTED_AT, id: HOST }),
          tokenHashOf('token'),
          null,
          later(5_000),
        ),
      ).toThrow(UnknownHostError);
    });

    it('is lost, not drained, when no host claims it within the grace', () => {
      const sandbox = requested();

      expect(
        sandbox.drainedWhenDue(DRAIN_POLICY, later(GRACE_MS)).current,
      ).toBe('gone');
      expect(() => sandbox.drain()).toThrow(InconsistentStateError);
    });

    it('is not warm, so it fits no offer for a warm sandbox', () => {
      expect(requested().warmFits(RunnerOffer.none())).toBe(false);
    });

    it('takes no run before a host starts it', () => {
      expect(() => requested().holdRun(RunId.of('run_1'), later(1))).toThrow(
        InconsistentStateError,
      );
    });
  });

  describe('held by editors', () => {
    const idle = () => started().releaseRun(RunId.of('run_1'), later(0));

    it('takes one lease per connection, renewed in place, and stays idle for runs', () => {
      const held = idle()
        .holdAttached(editor('conn_1'), later(1_000))
        .holdAttached(editor('conn_1'), later(31_000));

      expect(held.leases).toEqual([
        SandboxLease.of(editor('conn_1'), later(31_000)),
      ]);
      expect(held.idleSince).toEqual(later(0));
      expect(held.takesRunOn(reporting, NOW)).toBe(true);
    });

    it('gives an editor lease to editors only', () => {
      expect(() =>
        idle().holdAttached(LeaseHolder.run(RunId.of('run_2')), later(1_000)),
      ).toThrow(InconsistentStateError);
      expect(idle().holdsAttached(LeaseHolder.run(RunId.of('run_1')))).toBe(
        false,
      );
    });

    it('keeps its editors while a run holds it, and drops editor leases that expired', () => {
      const shared = started()
        .holdAttached(editor('conn_1'), later(0))
        .holdAttached(editor('conn_2'), later(ATTACHED_LEASE_MS));

      const live = shared.withoutExpiredLeases(later(ATTACHED_LEASE_MS));

      expect(live.holdsRun(RunId.of('run_1'))).toBe(true);
      expect(live.holdsAttached(editor('conn_1'))).toBe(false);
      expect(live.holdsAttached(editor('conn_2'))).toBe(true);
      expect(
        shared
          .releaseRun(RunId.of('run_1'), later(1))
          .holdsAttached(editor('conn_2')),
      ).toBe(true);
    });

    it('counts the grace from the moment its last editor leaves', () => {
      const left = idle()
        .holdAttached(editor('conn_1'), later(1_000))
        .releaseAttached(editor('conn_1'), later(GRACE_MS * 3));

      expect(left.leases).toEqual([]);
      expect(left.idleSince).toEqual(later(GRACE_MS * 3));
      expect(left.drainDue(DRAIN_POLICY, later(GRACE_MS * 4 - 1))).toBe(false);
      expect(left.drainDue(DRAIN_POLICY, later(GRACE_MS * 4))).toBe(true);
      expect(left.releaseAttached(editor('conn_1'), later(GRACE_MS * 5))).toBe(
        left,
      );
    });

    it('drops an editor lease nobody renewed, and then drains after the grace', () => {
      const forgotten = idle().holdAttached(editor('conn_1'), later(0));
      const expiry = later(ATTACHED_LEASE_MS);

      expect(
        forgotten.drainedWhenDue(DRAIN_POLICY, later(ATTACHED_LEASE_MS - 1)),
      ).toBe(forgotten);

      const dropped = forgotten.drainedWhenDue(DRAIN_POLICY, expiry);

      expect(dropped.leases).toEqual([]);
      expect(dropped.statusOn(reporting, NOW)).toBe('ready');
      expect(dropped.idleSince).toEqual(expiry);
      expect(
        dropped.drainedWhenDue(
          DRAIN_POLICY,
          new Date(expiry.getTime() + GRACE_MS),
        ).current,
      ).toBe('draining');
    });

    it('drains at the editor limit even while an editor renews its lease', () => {
      const renewed = idle().holdAttached(
        editor('conn_1'),
        later(EDITOR_LIMIT_MS - 1),
      );

      expect(
        renewed.drainedWhenDue(DRAIN_POLICY, later(EDITOR_LIMIT_MS)).current,
      ).toBe('draining');
    });

    it('lets an editor hold a sandbox that waits for a host', () => {
      const requested = Sandbox.request({
        id: SandboxId.of('sandbox_r'),
        workspaceId: WorkspaceId.of('ws_1'),
        key: SandboxKey.of('task-task_1'),
        at: STARTED_AT,
      }).holdAttached(editor('conn_1'), later(1_000));

      expect(requested.holdsAttached(editor('conn_1'))).toBe(true);
      expect(
        Sandbox.rehydrate({
          id: requested.id,
          workspaceId: requested.workspaceId,
          key: requested.key,
          stage: requested.stage,
          leases: requested.leases,
          idleSince: requested.idleSince,
          hostMissedSince: requested.hostMissedSince,
          startedAt: requested.startedAt,
          base: requested.base,
          version: 0,
        }).holdsAttached(editor('conn_1')),
      ).toBe(true);
    });

    it('takes no editor once it drains', () => {
      const drained = idle().drain();

      expect(drained.holdAttached(editor('conn_1'), later(1_000))).toBe(
        drained,
      );
    });
  });

  describe('held by forwards', () => {
    const idle = () => started().releaseRun(RunId.of('run_1'), later(0));

    it('ties a forward lease to the person who took it and the port it forwards', () => {
      const forwarded = idle().holdAttached(forward('fwd_1'), later(1_000));

      expect(
        forwarded.holdsAttached(
          LeaseHolder.forward('fwd_1', { person: 'user_bea', port: 5173 }),
        ),
      ).toBe(false);
      expect(forwarded.holdsAttached(forward('fwd_1', 6006))).toBe(false);
      expect(() => LeaseHolder.of('forward', 'fwd_1')).toThrow(
        InconsistentStateError,
      );
      expect(() =>
        LeaseHolder.of('editor', 'conn_1', { person: 'user_ada', port: 5173 }),
      ).toThrow(InconsistentStateError);
      expect(() =>
        LeaseHolder.forward('fwd_1', { person: '  ', port: 5173 }),
      ).toThrow(InconsistentStateError);
      expect(() =>
        LeaseHolder.forward('fwd_1', { person: 'user_ada', port: 0 }),
      ).toThrow(InconsistentStateError);
    });

    it('finds the live forward of a person and a port, and none once it expired', () => {
      const forwarded = idle().holdAttached(forward('fwd_1'), later(1_000));

      expect(forwarded.liveForwardOf('user_ada', 5173, later(2_000))?.id).toBe(
        'fwd_1',
      );
      expect(
        forwarded.liveForwardOf('user_ada', 6006, later(2_000)),
      ).toBeNull();
      expect(
        forwarded.liveForwardOf('user_bea', 5173, later(2_000)),
      ).toBeNull();
      expect(
        forwarded.liveForwardOf(
          'user_ada',
          5173,
          later(1_000 + ATTACHED_LEASE_MS),
        ),
      ).toBeNull();
    });

    it('renews a live lease, and does not bring back one that expired or was never taken', () => {
      const forwarded = idle().holdAttached(forward('fwd_1'), later(1_000));
      const renewed = forwarded.renewAttached(forward('fwd_1'), later(61_000));

      expect(renewed.leases).toEqual([
        SandboxLease.of(forward('fwd_1'), later(61_000)),
      ]);

      const lapsed = later(1_000 + ATTACHED_LEASE_MS);
      expect(forwarded.renewAttached(forward('fwd_1'), lapsed)).toBe(forwarded);
      expect(
        idle().renewAttached(forward('fwd_2'), later(1_000)).leases,
      ).toEqual([]);
    });

    it('renews no lease of a sandbox that is gone', () => {
      const gone = idle()
        .holdAttached(forward('fwd_1'), later(1_000))
        .lost(later(2_000));

      expect(gone.renewAttached(forward('fwd_1'), later(3_000))).toBe(gone);
    });

    it('keeps a forward lease like an editor lease, but does not count it as an editor', () => {
      const forwarded = idle().holdAttached(forward('fwd_1'), later(1_000));

      expect(forwarded.holdsAttached(forward('fwd_1'))).toBe(true);
      expect(forwarded.holdsAttached(editor('fwd_1'))).toBe(false);
      expect(forwarded.holdsAnEditorAt(later(1_000))).toBe(false);
      expect(forwarded.isAttachedAt(later(1_000))).toBe(true);
      expect(forwarded.isAttachedAt(later(1_000 + ATTACHED_LEASE_MS))).toBe(
        false,
      );
    });

    it('stays for a queued run while a forward holds it', () => {
      const forwarded = idle().holdAttached(forward('fwd_1'), NOW);

      expect(forwarded.waitsForFollowUpOn(reporting, NOW)).toBe(false);
      expect(forwarded.drainedForQueuedRun(reporting, NOW)).toBe(forwarded);
    });

    it('waits for its forward when retired, and drains when the lease expires', () => {
      const retiring = idle()
        .holdAttached(forward('fwd_1'), later(1_500))
        .retire(later(2_000));

      expect(retiring.current).toBe('open');
      expect(
        retiring.withoutExpiredLeases(later(1_500 + ATTACHED_LEASE_MS)).current,
      ).toBe('draining');
    });

    it('drains after the editor limit while a forward is renewed', () => {
      const forwarded = idle().holdAttached(
        forward('fwd_1'),
        later(DRAIN_POLICY.attachedLimitMs),
      );

      expect(
        forwarded.drainDue(
          DRAIN_POLICY,
          later(DRAIN_POLICY.attachedLimitMs - 1),
        ),
      ).toBe(false);
      expect(
        forwarded.drainDue(DRAIN_POLICY, later(DRAIN_POLICY.attachedLimitMs)),
      ).toBe(true);
    });
  });

  describe('held for the archive of a run', () => {
    const RUN = RunId.of('run_1');

    const archiving = () =>
      started().holdArchiveOf(RUN, 1, later(500)).releaseRun(RUN, later(1_000));

    it('takes the lease only from the run that holds it, or renews it', () => {
      const idle = started().releaseRun(RUN, later(1_000));

      expect(started().holdArchiveOf(RunId.of('run_2'), 1, later(500))).toEqual(
        started(),
      );
      expect(idle.holdArchiveOf(RUN, 1, later(2_000))).toBe(idle);
      expect(idle.renewArchiveOf(RUN, 1, later(2_000))).toBe(idle);

      const renewed = archiving().renewArchiveOf(RUN, 1, later(30_000));

      expect(renewed.archivedAttemptOf(RUN, later(30_000))).toBe(1);
      expect(renewed.leases).toEqual([
        SandboxLease.of(LeaseHolder.archive(RUN), later(30_000), 1),
      ]);
    });

    it('holds the lease for one attempt: no renewal or second hold of another, nor of one that expired', () => {
      const held = started().holdArchiveOf(RUN, 2, later(500));

      expect(held.archivedAttemptOf(RUN, later(500))).toBe(2);
      expect(held.holdArchiveOf(RUN, 3, later(600))).toBe(held);
      expect(held.renewArchiveOf(RUN, 1, later(600))).toBe(held);

      const lapsed = archiving();
      const due = later(500 + ARCHIVE_LEASE_MS);

      expect(lapsed.archivedAttemptOf(RUN, due)).toBeNull();
      expect(lapsed.renewArchiveOf(RUN, 1, due)).toBe(lapsed);
      expect(
        started()
          .holdArchiveOf(RUN, 1, later(500))
          .retireRun(RUN, later(1_000))
          .keptBy(reporting, due),
      ).toBe(false);
      expect(() => SandboxLease.of(LeaseHolder.archive(RUN), later(0))).toThrow(
        InconsistentStateError,
      );
      expect(() => SandboxLease.of(LeaseHolder.run(RUN), later(0), 0)).toThrow(
        InconsistentStateError,
      );
    });

    it('takes no archive lease when it has no key, and holds none beside another run', () => {
      const keyless = aSandbox({
        workspaceId: WorkspaceId.of('ws_1'),
        key: null,
        hostId: HOST,
        at: STARTED_AT,
      });

      expect(keyless.holdArchiveOf(RUN, 1, later(500))).toBe(keyless);
      expect(() =>
        withLeases(
          [
            SandboxLease.of(LeaseHolder.archive(RUN), later(0), 1),
            SandboxLease.of(LeaseHolder.run(RunId.of('run_2')), later(0)),
          ],
          null,
        ),
      ).toThrow(InconsistentStateError);
      expect(
        withLeases(
          [
            SandboxLease.of(LeaseHolder.run(RUN), later(0)),
            SandboxLease.of(LeaseHolder.archive(RUN), later(0), 1),
          ],
          null,
        ).holdsArchiveOf(RUN),
      ).toBe(true);
    });

    it('takes no next run and keeps its key while the run’s archive holds it', () => {
      const sandbox = archiving();

      expect(sandbox.holdsRun(RUN)).toBe(false);
      expect(sandbox.holdsArchiveOf(RUN)).toBe(true);
      expect(sandbox.isIdle).toBe(false);
      expect(sandbox.isLive).toBe(true);
      expect(sandbox.takesRunOn(reporting, NOW)).toBe(false);
      expect(
        sandbox
          .holdRunFor(
            {
              runId: RunId.of('run_2'),
              workspaceId: WorkspaceId.of('ws_1'),
              key: SandboxKey.of('task-task_1'),
            },
            reporting,
            later(2_000),
          )
          .holdsRun(RunId.of('run_2')),
      ).toBe(false);
      expect(sandbox.drainDue(DRAIN_POLICY, later(GRACE_MS * 2))).toBe(false);
    });

    it('takes the next run once the archive releases it, idle from then', () => {
      expect(archiving().releaseArchiveOf(RUN, 2, later(15_000))).toEqual(
        archiving(),
      );

      const released = archiving().releaseArchiveOf(RUN, 1, later(15_000));

      expect(released.leases).toEqual([]);
      expect(released.idleSince).toEqual(later(15_000));
      expect(released.takesRunOn(reporting, NOW)).toBe(true);
      expect(released.releaseArchiveOf(RUN, 1, later(16_000))).toBe(released);
    });

    it('is kept by its host while the archive holds it, even once a retiring run drains it', () => {
      const retired = started()
        .holdArchiveOf(RUN, 1, later(500))
        .retireRun(RUN, later(1_000));

      expect(retired.current).toBe('draining');
      expect(retired.keptBy(reporting, NOW)).toBe(true);
      expect(retired.keptBy(stopping, NOW)).toBe(true);
      expect(retired.takesRunOn(reporting, NOW)).toBe(false);
      expect(
        retired.releaseArchiveOf(RUN, 1, later(15_000)).keptBy(reporting, NOW),
      ).toBe(false);
    });

    it('stays ready for an editor when a retiring run leaves it to its archive and an editor', () => {
      const edited = started()
        .holdAttached(editor('conn_1'), later(200))
        .holdArchiveOf(RUN, 1, later(500))
        .retireRun(RUN, later(1_000));

      expect(edited.current).toBe('open');
      expect(edited.releaseArchiveOf(RUN, 1, later(15_000)).isIdle).toBe(true);
    });

    it('drops an archive lease nobody renewed, and is idle from then', () => {
      const sandbox = archiving();
      const due = SandboxLease.archiveRenewedBefore(
        later(500 + ARCHIVE_LEASE_MS),
      );

      expect(due).toEqual(later(500));
      expect(
        sandbox.withoutExpiredLeases(later(500 + ARCHIVE_LEASE_MS - 1)),
      ).toBe(sandbox);

      const expired = sandbox.withoutExpiredLeases(
        later(500 + ARCHIVE_LEASE_MS),
      );

      expect(expired.holdsArchiveOf(RUN)).toBe(false);
      expect(expired.idleSince).toEqual(later(500 + ARCHIVE_LEASE_MS));
      expect(expired.takesRunOn(reporting, NOW)).toBe(true);
    });

    it('cannot be idle while an archive holds it', () => {
      expect(() =>
        withLeases(
          [SandboxLease.of(LeaseHolder.archive(RUN), later(0), 1)],
          later(0),
        ),
      ).toThrow(InconsistentStateError);
    });
  });

  describe('a warm sandbox', () => {
    const warmPart = WarmPart.of({
      lineId: LineId.of('line_1'),
      placement: RunnerPlacement.of(['gpu']),
      checkouts: [{ path: 'widgets', setup: 'npm ci' }],
      fingerprint: 'fingerprint_1',
    });
    const fitting = RunnerOffer.of(['gpu', 'linux']);
    const requested = () =>
      Sandbox.requestWarm({
        id: SandboxId.of('sandbox_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        warm: warmPart,
        at: STARTED_AT,
      });
    const placed = () =>
      requested().placeWarmOn(
        reporting,
        fitting,
        tokenHashOf('sandbox_1'),
        null,
        STARTED_AT,
      );
    const firstRun = {
      runId: RunId.of('run_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      key: SandboxKey.of('work/task-task_1'),
      line: LineId.of('line_1'),
      lineFingerprint: 'fingerprint_1',
    };

    it('is requested with no key, no host and no lease', () => {
      const sandbox = requested();

      expect(sandbox.key).toBeNull();
      expect(sandbox.isRequested).toBe(true);
      expect(sandbox.isWarm).toBe(true);
      expect(sandbox.leases).toEqual([]);
      expect(sandbox.warm).toBe(warmPart);
    });

    it('starts only on a host that offers its placement', () => {
      expect(requested().warmFits(fitting)).toBe(true);
      expect(requested().warmFits(RunnerOffer.of(['linux']))).toBe(false);
      expect(() =>
        requested().placeWarmOn(
          reporting,
          RunnerOffer.of(['linux']),
          tokenHashOf('sandbox_1'),
          null,
          STARTED_AT,
        ),
      ).toThrow(InconsistentStateError);
      expect(() =>
        requested().placeOn(
          reporting,
          tokenHashOf('sandbox_1'),
          null,
          STARTED_AT,
        ),
      ).toThrow(InconsistentStateError);
      expect(placed().isOn(HOST)).toBe(true);
      expect(placed().isIdle).toBe(true);
    });

    it('starts on no host that stops', () => {
      const stopping = aHost({ id: HOST, at: STARTED_AT, stopping: true });

      expect(requested().warmFitsOn(reporting, fitting, STARTED_AT)).toBe(true);
      expect(requested().warmFitsOn(stopping, fitting, STARTED_AT)).toBe(false);
    });

    it('takes a first run once ready, and the run’s key adopts it', () => {
      const adopted = placed().adoptFor(firstRun, reporting, NOW);

      expect(placed().takesFirstRunOn(reporting, NOW)).toBe(true);
      expect(adopted.key).toEqual(firstRun.key);
      expect(adopted.warm).toBeNull();
      expect(adopted.isWarm).toBe(false);
      expect(adopted.holdsRun(firstRun.runId)).toBe(true);
      expect(adopted.isIdle).toBe(false);
    });

    it('is adopted at most once, and never while it starts, by a keyless run or by another workspace', () => {
      const adopted = placed().adoptFor(firstRun, reporting, NOW);
      const again = adopted
        .releaseRun(firstRun.runId, later(2_000))
        .adoptFor(
          { ...firstRun, runId: RunId.of('run_2'), key: SandboxKey.of('x') },
          reporting,
          later(3_000),
        );

      expect(again.key).toEqual(firstRun.key);
      expect(again.holdsRun(RunId.of('run_2'))).toBe(false);
      expect(placed().adoptFor(firstRun, silent, NOW)).toEqual(placed());
      expect(
        placed().adoptFor({ ...firstRun, key: null }, reporting, NOW).key,
      ).toBeNull();
      expect(
        placed().adoptFor(
          { ...firstRun, workspaceId: WorkspaceId.of('ws_2') },
          reporting,
          NOW,
        ).isWarm,
      ).toBe(true);
    });

    it('is adopted by no run of another line, or of no line', () => {
      expect(
        placed().adoptFor(
          { ...firstRun, line: LineId.of('line_2') },
          reporting,
          NOW,
        ).isWarm,
      ).toBe(true);
      expect(
        placed().adoptFor({ ...firstRun, line: null }, reporting, NOW).isWarm,
      ).toBe(true);
    });

    it('is adopted by no run ordered under another setup of its line, or under none', () => {
      expect(
        placed().adoptFor(
          { ...firstRun, lineFingerprint: 'fingerprint_2' },
          reporting,
          NOW,
        ).isWarm,
      ).toBe(true);
      expect(
        placed().adoptFor(
          { ...firstRun, lineFingerprint: null },
          reporting,
          NOW,
        ).isWarm,
      ).toBe(true);
    });

    it('is removed when retired before a host starts it, and drains when retired on a host', () => {
      expect(requested().retireWarm()).toBe('removed');

      const drained = placed().retireWarm();

      expect(drained).not.toBe('removed');
      expect(drained !== 'removed' && drained.current).toBe('draining');
      expect(drained !== 'removed' && drained.warm).toBeNull();
    });

    it('drains for a queued run only while it waits on its host for a first run', () => {
      const drained = placed().drainedForQueuedRun(reporting, NOW);
      const adopted = placed().adoptFor(firstRun, reporting, NOW);

      expect(drained.current).toBe('draining');
      expect(drained.warm).toBeNull();
      expect(adopted.drainedForQueuedRun(reporting, NOW)).toBe(adopted);
      expect(placed().drainedForQueuedRun(silent, NOW).current).toBe('open');
    });

    it('is left alone when retired once a run adopted it', () => {
      const adopted = placed().adoptFor(firstRun, reporting, NOW);

      expect(adopted.retireWarm()).toBe(adopted);
    });

    it('takes no editor while it waits for its first run', () => {
      const sandbox = placed();

      expect(sandbox.holdAttached(editor('conn_1'), NOW)).toBe(sandbox);
    });

    it('stays past the idle grace, and drains at the warm age counted from its start', () => {
      const sandbox = placed();

      expect(sandbox.drainedWhenDue(DRAIN_POLICY, later(GRACE_MS * 2))).toBe(
        sandbox,
      );

      const drained = sandbox.drainedWhenDue(DRAIN_POLICY, later(WARM_AGE_MS));

      expect(drained.current).toBe('draining');
      expect(drained.warm).toBeNull();
      expect(drained.lost(later(WARM_AGE_MS + 1)).lostWhileWarm).toBe(false);
    });

    it('is gone, and not lost while warm, when no host started it before the warm age', () => {
      const lost = requested().drainedWhenDue(DRAIN_POLICY, later(WARM_AGE_MS));

      expect(lost.current).toBe('gone');
      expect(lost.lostWhileWarm).toBe(false);
    });

    it('drains when its host stops, so that it does not count as lost', () => {
      const drained = placed().drainedByStopOf(HOST);

      expect(drained.current).toBe('draining');
      expect(drained.droppedBy(HOST, NOW).lostWhileWarm).toBe(false);
    });

    it('stays when another host stops, before a host starts it, and once a run adopted it', () => {
      const other = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDF');
      const sandbox = placed();
      const waiting = requested();
      const adopted = placed().adoptFor(firstRun, reporting, NOW);

      expect(sandbox.drainedByStopOf(other)).toBe(sandbox);
      expect(waiting.drainedByStopOf(HOST)).toBe(waiting);
      expect(adopted.drainedByStopOf(HOST)).toBe(adopted);
    });

    it('counts as lost while warm when its host goes silent before a run adopts it', () => {
      expect(
        placed().strandedOn(reporting, later(10 * 60_000)).lostWhileWarm,
      ).toBe(true);
    });

    it('counts as lost while warm when its host drops it before a run adopts it', () => {
      expect(placed().droppedBy(HOST, NOW).lostWhileWarm).toBe(true);
      expect(
        placed()
          .adoptFor(firstRun, reporting, NOW)
          .droppedBy(HOST, later(2_000)).lostWhileWarm,
      ).toBe(false);
    });

    it('cannot be warm with a key or a lease', () => {
      const sandbox = placed();
      const state = {
        id: sandbox.id,
        workspaceId: sandbox.workspaceId,
        key: null,
        stage: sandbox.stage,
        leases: sandbox.leases,
        idleSince: sandbox.idleSince,
        hostMissedSince: sandbox.hostMissedSince,
        startedAt: sandbox.startedAt,
        base: sandbox.base,
        version: 0,
      };

      expect(Sandbox.rehydrate(state).isWarm).toBe(true);
      expect(() =>
        Sandbox.rehydrate({ ...state, key: SandboxKey.of('work/task-task_1') }),
      ).toThrow(InconsistentStateError);
      expect(() =>
        Sandbox.rehydrate({ ...state, stage: sandbox.lost(NOW).stage }),
      ).not.toThrow();
      expect(() =>
        Sandbox.rehydrate({
          ...state,
          key: SandboxKey.of('work/task-task_1'),
          stage: sandbox.lost(NOW).stage,
        }),
      ).toThrow(InconsistentStateError);
      expect(() =>
        Sandbox.rehydrate({
          ...state,
          leases: [SandboxLease.of(editor('conn_1'), NOW)],
        }),
      ).toThrow(InconsistentStateError);
    });
  });

  describe('status and idleness from plain facts', () => {
    it('calls an open sandbox ready only when its own host is online and reports it', () => {
      const facts = {
        state: 'open' as const,
        placedOnHost: true,
        hostOnline: true,
        reportedByHost: true,
      };

      expect(Sandbox.statusFrom(facts)).toBe('ready');
      expect(Sandbox.statusFrom({ ...facts, placedOnHost: false })).toBe(
        'starting',
      );
      expect(Sandbox.statusFrom({ ...facts, hostOnline: false })).toBe(
        'starting',
      );
      expect(Sandbox.statusFrom({ ...facts, reportedByHost: false })).toBe(
        'starting',
      );
      expect(Sandbox.statusFrom({ ...facts, state: 'draining' })).toBe(
        'draining',
      );
    });

    it('calls a sandbox idle and live while it holds no run and is not gone', () => {
      const idleSince = new Date('2026-11-14T12:00:00.000Z');

      expect(Sandbox.isIdleAndLive({ state: 'open', idleSince })).toBe(true);
      expect(Sandbox.isIdleAndLive({ state: 'draining', idleSince })).toBe(
        true,
      );
      expect(Sandbox.isIdleAndLive({ state: 'gone', idleSince })).toBe(false);
      expect(Sandbox.isIdleAndLive({ state: 'open', idleSince: null })).toBe(
        false,
      );
    });
  });
});

describe('Sandbox events for waiting claims', () => {
  const SANDBOX = SandboxId.of('sandbox_1');
  const WORKSPACE = WorkspaceId.of('ws_1');

  it('records that it was requested, for a key or warm', () => {
    const requested = Sandbox.request({
      id: SANDBOX,
      workspaceId: WORKSPACE,
      key: SandboxKey.of('task-task_1'),
      at: STARTED_AT,
    });
    const warm = Sandbox.requestWarm({
      id: SANDBOX,
      workspaceId: WORKSPACE,
      warm: WarmPart.of({
        lineId: LineId.of('line_1'),
        placement: RunnerPlacement.of(['gpu']),
        checkouts: [{ path: 'widgets', setup: 'npm ci' }],
        fingerprint: 'setup_1',
      }),
      at: STARTED_AT,
    });

    expect(requested.pullEvents()).toEqual([
      new SandboxRequested(SANDBOX, WORKSPACE),
    ]);
    expect(warm.pullEvents()).toEqual([
      new SandboxRequested(SANDBOX, WORKSPACE),
    ]);
  });

  it('records nothing when an editor lets go of it while it is idle already', () => {
    const idle = started()
      .releaseRun(RunId.of('run_1'), later(1_000))
      .holdAttached(editor('conn_1'), later(2_000));
    idle.pullEvents();

    const released = idle.releaseAttached(editor('conn_1'), later(3_000));

    expect(released.leases).toEqual([]);
    expect(released.pullEvents()).toEqual([]);
  });

  it('fetches no repositories for a base when it builds none', () => {
    expect(started().fetchesForBaseAt(NOW)).toBe(false);
  });

  it('records that it became idle when its last run lets go of it, and nothing when a run takes it', () => {
    const sandbox = started();
    sandbox.pullEvents();

    const idle = sandbox.releaseRun(RunId.of('run_1'), later(1_000));

    expect(idle.pullEvents()).toEqual([
      new SandboxBecameIdle(SANDBOX, WORKSPACE),
    ]);
    expect(idle.holdRun(RunId.of('run_2'), later(2_000)).pullEvents()).toEqual(
      [],
    );
  });

  it('records that it drained, and not that it became idle, when the run that retires it lets go', () => {
    const sandbox = started();
    sandbox.pullEvents();

    const retired = sandbox.retireRun(RunId.of('run_1'), later(1_000));

    expect(retired.current).toBe('draining');
    expect(retired.pullEvents()).toEqual([
      new SandboxDrained(SANDBOX, WORKSPACE),
    ]);
  });

  it('records that it was lost once, and nothing when lost again', () => {
    const sandbox = started();
    sandbox.pullEvents();

    const lost = sandbox.lost(later(1_000));

    expect(lost.pullEvents()).toEqual([new SandboxLost(SANDBOX, WORKSPACE)]);
    expect(lost.lost(later(2_000)).pullEvents()).toEqual([]);
  });
});
