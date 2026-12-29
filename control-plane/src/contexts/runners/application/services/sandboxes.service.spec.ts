import { Sandboxes } from '@runners/application/services/sandboxes.service';
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import {
  aHost,
  aHostReport,
  aSandboxReport,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  aSandbox,
  aWarmSandboxOn,
  DRAIN_POLICY,
  GRACE_MS,
  SANDBOX_POOL,
  sandboxTokens,
  storedSandboxes,
  theSandbox,
  tokenHashOf,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { SandboxVersionConflictError } from '@runners/domain/exceptions/sandbox-version-conflict.error';
import { UnknownHostError } from '@runners/domain/exceptions/unknown-host.error';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import {
  ARCHIVE_LEASE_MS,
  ATTACHED_LEASE_MS,
} from '@runners/domain/value-objects/sandbox-lease.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import {
  entriesApart,
  FakeOutage,
} from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const editor = (holder: string) => ({ kind: 'editor' as const, holder });

const STARTED_AT = new Date('2026-10-30T10:00:00.000Z');

const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);

const HOST = '01J8ZQ4Y7N3K5V2W9X6RTBHCDE';

const OTHER_HOST = '01J8ZQ4Y7N3K5V2W9X6RTBHCDF';

const WORKSPACE = WorkspaceId.of('ws_1');

const placed = (
  id: string,
  input: { key?: string | null; runId?: string; host?: string } = {},
) =>
  aSandbox({
    id,
    workspaceId: WORKSPACE,
    key: input.key,
    hostId: HostId.of(input.host ?? HOST),
    runId: input.runId,
    at: STARTED_AT,
  });

const refuseSaving = (
  sandboxes: ReturnType<typeof storedSandboxes>['sandboxes'],
  id: string,
  error: Error,
): void => {
  const save = sandboxes.save.getMockImplementation();

  sandboxes.save.mockImplementation(async (sandbox) => {
    if (sandbox.id.value === id) {
      throw error;
    }
    await save?.(sandbox);
  });
};

const serving = (
  input: {
    known?: Sandbox[];
    silentHosts?: string[];
    reported?: string[];
    stopping?: boolean;
    now?: Date;
    workingCopies?: WorkingCopyStore | null;
  } = {},
) => {
  const { stored, sandboxes, placements } = storedSandboxes(
    { silentHosts: () => input.silentHosts ?? [] },
    ...(input.known ?? []),
  );
  const reported =
    input.reported ?? (input.known ?? []).map((each) => each.id.value);
  const heardAt = (host: string) =>
    input.silentHosts?.includes(host) ? later(-10 * 60_000) : STARTED_AT;
  const { stored: hostsStored, hosts } = storedHosts(
    aHost({
      id: HostId.of(HOST),
      sandboxes: reported,
      stopping: input.stopping,
      at: heardAt(HOST),
    }),
    aHost({
      id: HostId.of(OTHER_HOST),
      sandboxes: reported,
      at: heardAt(OTHER_HOST),
    }),
  );
  let next = 0;
  const { apart, reported: failures } = entriesApart(
    () => input.now ?? STARTED_AT,
  );
  const service = new Sandboxes(
    sandboxes,
    hosts,
    placements,
    DRAIN_POLICY,
    { generate: () => `sandbox_new_${++next}` },
    sandboxTokens(),
    { now: () => input.now ?? STARTED_AT, sleep: async () => {} },
    partial<LoggerPort>({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
    { of: async () => input.workingCopies ?? null, exists: async () => true },
    apart,
  );

  return {
    stored,
    sandboxes,
    placements,
    hosts: hostsStored,
    service,
    reported: failures,
  };
};

const forRun = (
  runId: string,
  key: string | null = 'task-task_1',
  attempt = 1,
) => ({
  workspaceId: WORKSPACE.value,
  key,
  line: 'line_1',
  lineFingerprint: 'fingerprint_1',
  hostId: HOST,
  runId,
  attempt,
});

const KEPT = WorkingCopyStore.of({ store: 's3://team-a', base: 'base-v1' });

describe('Sandboxes', () => {
  it('starts a sandbox for a run on the host that claimed it, held by the run', async () => {
    const { stored, service } = serving();

    const { id, token } = theSandbox(
      await service.holdForRun(forRun('run_1'), STARTED_AT),
    );
    const sandbox = stored.get(id);

    expect(sandbox?.current).toBe('open');
    expect(sandbox?.hostId?.value).toBe(HOST);
    expect(sandbox?.tokenHash?.equals(tokenHashOf(token))).toBe(true);
    expect(sandbox?.key?.value).toBe('task-task_1');
    expect(sandbox?.holdsRun(RunId.of('run_1'))).toBe(true);
  });

  it('records the store and base of the host’s pool when the sandbox starts, and tells the host', async () => {
    const { stored, service } = serving({
      workingCopies: KEPT,
    });

    const started = theSandbox(
      await service.holdForRun(forRun('run_1'), STARTED_AT),
    );

    expect(started.workingCopies).toEqual({
      store: 's3://team-a',
      base: 'base-v1',
    });
    expect(stored.get(started.id)?.workingCopies?.base?.value).toBe('base-v1');
  });

  it('keeps the pool or trust of the host it starts on, and starts none on a host it does not know', async () => {
    const { stored, service } = serving();

    const { id } = theSandbox(
      await service.holdForRun(forRun('run_1'), STARTED_AT),
    );

    expect(stored.get(id)?.source?.equals(SANDBOX_POOL)).toBe(true);
    await expect(
      service.holdForRun(
        { ...forRun('run_2'), hostId: '01J8ZQ4Y7N3K5V2W9X6RTBHCDG' },
        STARTED_AT,
      ),
    ).rejects.toThrow(UnknownHostError);
  });

  it('keeps one open sandbox per key: the next run drains the sandbox before it', async () => {
    const { stored, service } = serving({
      known: [placed('sandbox_1').releaseRun(RunId.of('run_1'), STARTED_AT)],
    });

    const { id } = theSandbox(
      await service.holdForRun(forRun('run_2'), later(1_000)),
    );

    expect(stored.get('sandbox_1')?.current).toBe('draining');
    expect(stored.get(id)?.current).toBe('open');
    expect(
      [...stored.values()].filter(
        (each) => each.isOpen && each.key?.value === 'task-task_1',
      ),
    ).toHaveLength(1);
  });

  it('leaves the sandbox of a key to the run that works in it, until its host is offline', async () => {
    const working = serving({ known: [placed('sandbox_1')] });

    await expect(
      working.service.holdForRun(forRun('run_2'), later(1_000)),
    ).resolves.toBeNull();
    expect(working.stored.get('sandbox_1')?.current).toBe('open');
    expect(working.stored.size).toBe(1);

    const silent = serving({
      known: [placed('sandbox_1', { host: OTHER_HOST })],
      silentHosts: [OTHER_HOST],
    });
    const { id } = theSandbox(
      await silent.service.holdForRun(forRun('run_2'), later(1_000)),
    );

    expect(silent.stored.get('sandbox_1')?.current).toBe('draining');
    expect(silent.stored.get(id)?.holdsRun(RunId.of('run_2'))).toBe(true);
  });

  it('never shares a sandbox without a key', async () => {
    const { stored, service } = serving({
      known: [placed('sandbox_1', { key: null })],
    });

    await service.holdForRun(forRun('run_2', null), later(1_000));

    expect(stored.get('sandbox_1')?.current).toBe('open');
    expect([...stored.values()].filter((each) => each.isOpen)).toHaveLength(2);
  });

  it('releases the lease of a run that left, and leaves other sandboxes alone', async () => {
    const { stored, service } = serving({
      known: [
        placed('sandbox_1'),
        placed('sandbox_2', { key: 'chat-chat_1', runId: 'run_2' }),
      ],
    });

    await service.releaseRun('run_1', later(5_000));
    await service.releaseRun('run_9', later(5_000));

    expect(stored.get('sandbox_1')?.holdsRun(RunId.of('run_1'))).toBe(false);
    expect(stored.get('sandbox_1')?.idleSince).toEqual(later(5_000));
    expect(stored.get('sandbox_2')?.holdsRun(RunId.of('run_2'))).toBe(true);
  });

  it('keeps the new sandbox of a run that is back when it hears late, or twice, that the attempt before left', async () => {
    const { stored, service } = serving({ known: [placed('sandbox_1')] });
    const { id } = theSandbox(
      await service.holdForRun(forRun('run_1', undefined, 2), later(60_100)),
    );

    await service.releaseRun('run_1', later(60_200), 1);
    await service.releaseRun('run_1', later(60_300), 1);

    expect(stored.get('sandbox_1')?.isIdle).toBe(true);
    expect(stored.get(id)?.holdsRun(RunId.of('run_1'))).toBe(true);
    expect(stored.get(id)?.isIdle).toBe(false);

    // The clock of the server that hears it plays no part.
    await service.releaseRun('run_1', later(-60_000), 2);

    expect(stored.get(id)?.isIdle).toBe(true);
  });

  it('drains the sandbox of a run that retires it, and leaves other sandboxes alone', async () => {
    const { stored, service } = serving({
      known: [
        placed('sandbox_1'),
        placed('sandbox_2', { key: 'chat-chat_1', runId: 'run_2' }),
      ],
    });

    await service.retireRun('run_1', later(5_000));
    await service.retireRun('run_9', later(5_000));

    expect(stored.get('sandbox_1')?.current).toBe('draining');
    expect(stored.get('sandbox_2')?.current).toBe('open');
  });

  it('retires the open sandbox of a finished key: drains it when idle, and when a run holds it, once the run lets go', async () => {
    const { stored, service } = serving({
      known: [
        placed('sandbox_1').releaseRun(RunId.of('run_1'), STARTED_AT),
        placed('sandbox_2', { key: 'task-task_2', runId: 'run_2' }),
        placed('sandbox_3', { key: 'chat-chat_1', runId: 'run_3' }),
      ],
      now: later(5_000),
    });

    await service.retire(WORKSPACE.value, 'task-task_1');
    await service.retire(WORKSPACE.value, 'task-task_2');
    await service.retire(WORKSPACE.value, 'task-task_9');
    await service.retire('ws_2', 'chat-chat_1');

    expect(stored.get('sandbox_1')?.current).toBe('draining');
    expect(stored.get('sandbox_2')?.current).toBe('open');
    expect(stored.get('sandbox_2')?.isRetiring).toBe(true);
    expect(stored.get('sandbox_3')?.isRetiring).toBe(false);

    await service.releaseRun('run_2', later(6_000));

    expect(stored.get('sandbox_2')?.current).toBe('draining');
  });

  it('keeps the open sandbox of a key whose work goes on when its run lets go, and leaves one that drains', async () => {
    const { stored, service } = serving({
      known: [
        placed('sandbox_1').retire(STARTED_AT),
        placed('sandbox_2', { key: 'task-task_2', runId: 'run_2' }).drain(),
        placed('sandbox_3', { key: 'chat-chat_1', runId: 'run_3' }).retire(
          STARTED_AT,
        ),
      ],
      now: later(5_000),
    });

    await service.keepOpen(WORKSPACE.value, 'task-task_1');
    await service.keepOpen(WORKSPACE.value, 'task-task_2');
    await service.keepOpen(WORKSPACE.value, 'task-task_9');
    await service.keepOpen('ws_2', 'chat-chat_1');

    expect(stored.get('sandbox_1')?.isRetiring).toBe(false);
    expect(stored.get('sandbox_2')?.current).toBe('draining');
    expect(stored.get('sandbox_3')?.isRetiring).toBe(true);

    await service.releaseRun('run_1', later(6_000));

    expect(stored.get('sandbox_1')?.current).toBe('open');
  });

  it('replaces the open sandbox of a key at once, also while a run holds it, so it takes no next run', async () => {
    const { stored, service } = serving({
      known: [
        placed('sandbox_1'),
        placed('sandbox_2', { key: 'chat-chat_1', runId: 'run_2' }),
      ],
      now: later(5_000),
    });

    await service.replace(WORKSPACE.value, 'task-task_1');
    await service.replace(WORKSPACE.value, 'task-task_9');

    expect(stored.get('sandbox_1')?.current).toBe('draining');
    expect(stored.get('sandbox_2')?.current).toBe('open');
  });

  it('answers to drain each reported sandbox its host does not keep: unknown, on another host or draining', async () => {
    const { service, stored } = serving({
      known: [
        placed('sandbox_1'),
        placed('sandbox_3', { key: 'chat-chat_2' }).drain(),
        placed('sandbox_4', { key: 'chat-chat_3', host: OTHER_HOST }),
      ],
      reported: ['sandbox_1', 'sandbox_3', 'sandbox_4', 'sandbox_unknown'],
    });
    const before = [...stored.values()];

    await expect(
      service.toDrainOn(
        aHost({
          id: HostId.of(HOST),
          sandboxes: ['sandbox_1', 'sandbox_3', 'sandbox_4', 'sandbox_unknown'],
        }),
      ),
    ).resolves.toEqual(['sandbox_3', 'sandbox_4', 'sandbox_unknown']);
    expect([...stored.values()]).toEqual(before);
  });

  it('answers to drain the idle sandboxes of a host that stops, and keeps those a run holds until the run leaves', async () => {
    const { service } = serving({
      known: [
        placed('sandbox_1'),
        placed('sandbox_2', { key: 'chat-chat_1', runId: 'run_2' }).releaseRun(
          RunId.of('run_2'),
          later(500),
        ),
      ],
    });
    const stopping = aHost({
      id: HostId.of(HOST),
      sandboxes: ['sandbox_1', 'sandbox_2'],
      stopping: true,
    });

    await expect(service.toDrainOn(stopping)).resolves.toEqual(['sandbox_2']);

    await service.releaseRun('run_1', later(2_000));

    await expect(service.toDrainOn(stopping)).resolves.toEqual([
      'sandbox_1',
      'sandbox_2',
    ]);
  });

  it('loses a sandbox its host stopped reporting, and ignores the report of another host', async () => {
    const { stored, service } = serving({
      known: [
        placed('sandbox_1'),
        placed('sandbox_2', { key: 'chat-chat_1', host: OTHER_HOST }),
      ],
    });

    await service.droppedBy(
      HostId.of(HOST),
      SandboxId.of('sandbox_1'),
      later(1_000),
    );
    await service.droppedBy(
      HostId.of(HOST),
      SandboxId.of('sandbox_2'),
      later(1_000),
    );
    await service.droppedBy(
      HostId.of(HOST),
      SandboxId.of('sandbox_9'),
      later(1_000),
    );

    expect(stored.get('sandbox_1')?.current).toBe('gone');
    expect(stored.get('sandbox_1')?.goneAt).toEqual(later(1_000));
    expect(stored.get('sandbox_2')?.current).toBe('open');
  });

  it('loses a placed sandbox its host has not reported a minute after it started', async () => {
    const { stored, service } = serving({
      known: [placed('sandbox_1'), placed('sandbox_2', { key: 'chat-chat_1' })],
      reported: ['sandbox_2'],
    });

    await service.drainIdle(later(59_999));
    expect(stored.get('sandbox_1')?.current).toBe('open');

    await service.drainIdle(later(60_000));
    expect(stored.get('sandbox_1')?.current).toBe('gone');
    expect(stored.get('sandbox_2')?.current).toBe('open');
  });

  it('drains a sandbox idle past the grace, and loses sandboxes on silent hosts', async () => {
    const { stored, service } = serving({
      known: [
        placed('sandbox_1').releaseRun(RunId.of('run_1'), STARTED_AT),
        placed('sandbox_2', { key: 'chat-chat_1', runId: 'run_2' }).releaseRun(
          RunId.of('run_2'),
          later(1_000),
        ),
        placed('sandbox_3', { key: 'chat-chat_2', host: OTHER_HOST }),
      ],
      silentHosts: [OTHER_HOST],
    });

    await service.drainIdle(later(GRACE_MS));

    expect(stored.get('sandbox_1')?.current).toBe('draining');
    expect(stored.get('sandbox_2')?.current).toBe('open');
    expect(stored.get('sandbox_3')?.current).toBe('gone');
  });

  it('drains a retiring sandbox once the lease of its last editor expires, before the grace ends', async () => {
    const edited = placed('sandbox_1')
      .releaseRun(RunId.of('run_1'), STARTED_AT)
      .holdAttached(LeaseHolder.editor('conn_1'), later(1_000))
      .retire(later(2_000));
    const { stored, service } = serving({ known: [edited] });

    await service.drainIdle(later(1_000 + ATTACHED_LEASE_MS - 1));

    expect(stored.get('sandbox_1')?.current).toBe('open');

    await service.drainIdle(later(1_000 + ATTACHED_LEASE_MS));

    expect(stored.get('sandbox_1')?.current).toBe('draining');
  });

  it('removes sandboxes a day after they are gone', async () => {
    const { stored, service } = serving({
      known: [placed('sandbox_1').lost(STARTED_AT)],
    });

    await service.drainIdle(later(24 * 60 * 60_000 - 1));
    expect(stored.has('sandbox_1')).toBe(true);

    await service.drainIdle(later(24 * 60 * 60_000));
    expect(stored.has('sandbox_1')).toBe(false);
  });

  it('drains the sandboxes behind one that cannot be saved, and reports that one', async () => {
    const { stored, sandboxes, service, reported } = serving({
      known: [
        placed('sandbox_1').releaseRun(RunId.of('run_1'), STARTED_AT),
        placed('sandbox_2', { key: 'chat-chat_1', runId: 'run_2' }).releaseRun(
          RunId.of('run_2'),
          STARTED_AT,
        ),
      ],
    });
    refuseSaving(sandboxes, 'sandbox_1', new Error('the row is refused'));

    await service.drainIdle(later(GRACE_MS));

    expect(stored.get('sandbox_1')?.current).toBe('open');
    expect(stored.get('sandbox_2')?.current).toBe('draining');
    expect(reported).toMatchObject([
      { about: { source: 'Upkeep of idle sandboxes' } },
    ]);
  });

  it('drains the sandboxes behind one that cannot be read', async () => {
    const { stored, sandboxes, service, reported } = serving({
      known: [
        placed('sandbox_1').releaseRun(RunId.of('run_1'), STARTED_AT),
        placed('sandbox_2', { key: 'chat-chat_1', runId: 'run_2' }).releaseRun(
          RunId.of('run_2'),
          STARTED_AT,
        ),
      ],
    });
    const find = sandboxes.find.getMockImplementation();
    sandboxes.find.mockImplementation(async (id) => {
      if (id.value === 'sandbox_1') {
        throw new Error('the row cannot be read');
      }
      return (await find?.(id)) ?? null;
    });

    await service.drainIdle(later(GRACE_MS));

    expect(stored.get('sandbox_2')?.current).toBe('draining');
    // Once for each step of the upkeep that came to it.
    expect(new Set(reported.map((each) => each.about.source))).toEqual(
      new Set(['Upkeep of idle sandboxes']),
    );
  });

  it('loses the sandboxes of silent hosts behind one that cannot be saved', async () => {
    const { stored, sandboxes, service } = serving({
      known: ['sandbox_1', 'sandbox_2'].map((id) =>
        placed(id, { key: `chat-${id}`, host: OTHER_HOST }),
      ),
      silentHosts: [OTHER_HOST],
    });
    refuseSaving(sandboxes, 'sandbox_1', new Error('the row is refused'));

    await service.drainIdle(later(1_000));

    expect(stored.get('sandbox_1')?.current).toBe('open');
    expect(stored.get('sandbox_2')?.current).toBe('gone');
  });

  it('stops the upkeep at an outage', async () => {
    const { sandboxes, service, reported } = serving({
      known: [placed('sandbox_1').releaseRun(RunId.of('run_1'), STARTED_AT)],
    });
    refuseSaving(
      sandboxes,
      'sandbox_1',
      new FakeOutage('the database is down'),
    );

    await expect(service.drainIdle(later(GRACE_MS))).rejects.toThrow(
      'the database is down',
    );
    expect(reported).toEqual([]);
  });

  it('removes gone sandboxes in batches until none is left', async () => {
    const gone = Array.from({ length: 501 }, (_, each) =>
      placed(`sandbox_${each}`).lost(STARTED_AT),
    );
    const { stored, sandboxes, service } = serving({ known: gone });

    await service.drainIdle(later(24 * 60 * 60_000));

    expect(stored.size).toBe(0);
    expect(sandboxes.purgeGoneBefore).toHaveBeenCalledTimes(2);
  });

  it('removes gone sandboxes before a later step of the sweep fails', async () => {
    const { stored, sandboxes, service } = serving({
      known: [placed('sandbox_1').lost(STARTED_AT)],
    });
    sandboxes.idleSince.mockRejectedValueOnce(new Error('unreadable row'));

    await expect(service.drainIdle(later(24 * 60 * 60_000))).rejects.toThrow(
      'unreadable row',
    );
    expect(stored.has('sandbox_1')).toBe(false);
  });

  describe('the next run of a key with a live sandbox', () => {
    const idle = () =>
      placed('sandbox_1').releaseRun(RunId.of('run_1'), later(1_000));

    it('is taken by the ready sandbox on the host that claims for it', async () => {
      const { service } = serving({ known: [idle()] });

      await expect(service.takingRuns('sandbox_1', HOST)).resolves.toEqual({
        id: 'sandbox_1',
        workspaceId: WORKSPACE.value,
        key: 'task-task_1',
      });
      await expect(
        service.takingRuns('sandbox_1', OTHER_HOST),
      ).resolves.toBeNull();
      await expect(service.takingRuns('sandbox_9', HOST)).resolves.toBeNull();
    });

    it('is replaced when its host has updated the image the sandbox was made from', async () => {
      const IMAGE = 'ghcr.io/acme/runner:main';
      const made = `ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`;
      const { service, hosts } = serving({ known: [idle()] });

      await expect(service.imageUpdatedSince(HOST, IMAGE, made)).resolves.toBe(
        false,
      );

      const before = hosts.get(HOST);
      if (!before) {
        throw new Error('no host');
      }
      hosts.set(
        HOST,
        RunnerHost.fromHeartbeat({
          id: before.id,
          workspaceId: before.workspaceId,
          source: before.source,
          bootId: before.bootId,
          report: HostReport.of({
            name: 'build-box',
            release: '0.9.0',
            containerRuntime: 'docker',
            capacity: 4,
            running: [],
            images: [
              {
                image: IMAGE,
                digest: `ghcr.io/acme/runner@sha256:${'b'.repeat(64)}`,
                isDefault: true,
                harnesses: [{ id: 'claude-code', models: [] }],
              },
            ],
          }),
          sandboxes: before.sandboxes,
          at: STARTED_AT,
        }),
      );

      await expect(service.imageUpdatedSince(HOST, IMAGE, made)).resolves.toBe(
        true,
      );
      await expect(
        service.imageUpdatedSince(OTHER_HOST, IMAGE, made),
      ).resolves.toBe(false);
      await expect(
        service.imageUpdatedSince(HOST, IMAGE, 'not a digest!'),
      ).resolves.toBe(false);
    });

    describe('when its host gets another default image', () => {
      const OLD = 'ghcr.io/acme/runner:1';
      const NEW = 'ghcr.io/acme/runner:2';

      const servingImages = (
        known: Sandbox,
        images: readonly {
          image: string;
          isDefault: boolean;
          unavailableReason?: string;
        }[],
      ) => {
        const { service, hosts } = serving({ known: [known] });
        const before = hosts.get(HOST);
        if (!before) {
          throw new Error('no host');
        }
        hosts.set(
          HOST,
          RunnerHost.fromHeartbeat({
            id: before.id,
            workspaceId: before.workspaceId,
            source: before.source,
            bootId: before.bootId,
            report: HostReport.of({
              name: 'build-box',
              release: '0.9.0',
              containerRuntime: 'docker',
              capacity: 4,
              running: [],
              images: images.map((each) => ({
                ...each,
                harnesses: [{ id: 'claude-code', models: [] }],
              })),
            }),
            sandboxes: before.sandboxes,
            at: STARTED_AT,
          }),
        );
        return service;
      };

      const replaced = [{ image: NEW, isDefault: true }];
      const keptForALine = [...replaced, { image: OLD, isDefault: false }];

      it('has lost its image once the host names it no more', async () => {
        const service = servingImages(idle(), replaced);

        await expect(
          service.lostItsImage('sandbox_1', HOST, OLD),
        ).resolves.toBe(true);
        await expect(
          service.lostItsImage('sandbox_1', HOST, NEW),
        ).resolves.toBe(false);
        await expect(
          service.lostItsImage('sandbox_1', OTHER_HOST, OLD),
        ).resolves.toBe(false);
        await expect(
          service.lostItsImage('sandbox_9', HOST, OLD),
        ).resolves.toBe(false);
      });

      it('has lost its image as a warm sandbox of a line that names none, though the host names it for another line', async () => {
        const warm = aWarmSandboxOn(aHost({ at: STARTED_AT }), 'sandbox_1');

        await expect(
          servingImages(warm, keptForALine).lostItsImage(
            'sandbox_1',
            HOST,
            OLD,
          ),
        ).resolves.toBe(true);
      });

      it('has lost its image when the host still names it for a line but cannot start it', async () => {
        const service = servingImages(idle(), [
          ...replaced,
          { image: OLD, isDefault: false, unavailableReason: 'not allowed' },
        ]);

        await expect(
          service.lostItsImage('sandbox_1', HOST, OLD),
        ).resolves.toBe(true);
      });

      it('keeps its image while the host still names it for a line', async () => {
        await expect(
          servingImages(idle(), keptForALine).lostItsImage(
            'sandbox_1',
            HOST,
            OLD,
          ),
        ).resolves.toBe(false);
      });
    });

    it('is taken by no sandbox that has a run in it, or that drains', async () => {
      for (const sandbox of [placed('sandbox_1'), idle().drain()]) {
        const { service } = serving({ known: [sandbox] });

        await expect(service.takingRuns('sandbox_1', HOST)).resolves.toBeNull();
      }
    });

    it('holds the run in the sandbox it was claimed for', async () => {
      const { stored, service } = serving({ known: [idle()] });

      await expect(
        service.holdInSandbox('sandbox_1', forRun('run_2'), later(2_000)),
      ).resolves.toBe(true);
      expect(stored.get('sandbox_1')?.holdsRun(RunId.of('run_2'))).toBe(true);
      expect(stored.size).toBe(1);
    });

    it('is not held by a sandbox that took another run or drained meanwhile', async () => {
      for (const sandbox of [
        idle().holdRun(RunId.of('run_3'), later(1_500)),
        idle().drain(),
      ]) {
        const { stored, service } = serving({ known: [sandbox] });

        await expect(
          service.holdInSandbox('sandbox_1', forRun('run_2'), later(2_000)),
        ).resolves.toBe(false);
        expect(stored.get('sandbox_1')?.holdsRun(RunId.of('run_2'))).toBe(
          false,
        );
      }
    });

    it('is not held by a sandbox of another key', async () => {
      const { service } = serving({ known: [idle()] });

      await expect(
        service.holdInSandbox(
          'sandbox_1',
          forRun('run_2', 'task-task_2'),
          later(2_000),
        ),
      ).resolves.toBe(false);
    });

    it('names the keys that placed sandboxes keep until they are gone, except those on silent hosts', async () => {
      const { service, placements } = serving({
        known: [
          placed('sandbox_1'),
          placed('sandbox_2', { key: 'task-task_2' }),
          placed('sandbox_3', {
            key: 'chat-chat_1',
            host: OTHER_HOST,
          }).releaseRun(RunId.of('run_1'), later(1_000)),
          placed('sandbox_4', { key: 'task-task_4' }).drain(),
          placed('sandbox_5', { key: 'task-task_5' }).lost(later(1_000)),
          Sandbox.request({
            id: SandboxId.of('sandbox_6'),
            workspaceId: WORKSPACE,
            key: SandboxKey.of('task-task_6'),
            at: STARTED_AT,
          }),
        ],
        silentHosts: [],
      });

      expect(
        [...(await service.liveKeysIn(WORKSPACE.value, later(2_000)))].sort(),
      ).toEqual(['chat-chat_1', 'task-task_1', 'task-task_2', 'task-task_4']);
      expect(placements.liveKeysOnHostsHeardAfter).toHaveBeenCalledWith(
        WORKSPACE,
        RunnerHost.onlineCutoff(later(2_000)),
      );

      const silent = serving({
        known: [placed('sandbox_1')],
        silentHosts: [HOST],
      });

      await expect(
        silent.service.liveKeysIn(WORKSPACE.value, later(2_000)),
      ).resolves.toEqual([]);
    });
  });
  describe('the sweep of a sandbox whose host it does not know', () => {
    const missing = (known: Sandbox) => {
      const served = serving({ known: [known], silentHosts: [HOST] });
      served.hosts.delete(HOST);

      return served;
    };
    // Something else changes the sandbox after the sweep loaded it.
    const meanwhile = (
      { stored, sandboxes }: ReturnType<typeof missing>,
      change: () => void,
    ) => {
      const save = sandboxes.save.getMockImplementation();
      sandboxes.save.mockImplementationOnce(async (saved) => {
        change();
        const { version } = saved;
        const now = stored.get('sandbox_1');
        if (now?.version === version) {
          await save?.(now);
        }
        throw new SandboxVersionConflictError('sandbox_1');
      });
    };

    it('does not know a host of another workspace either, though it has the same id', async () => {
      const served = missing(placed('sandbox_1'));
      const now = later(2_000);
      const elsewhere = RunnerHost.fromHeartbeat({
        id: HostId.of(HOST),
        workspaceId: WorkspaceId.of('ws_elsewhere'),
        source: aHost().source,
        bootId: aHost().bootId,
        report: aHostReport(),
        sandboxes: aSandboxReport(['sandbox_1']),
        at: now,
      });
      served.hosts.set(HOST, elsewhere);

      await served.service.drainIdle(now);
      await served.service.foundOn(elsewhere);

      expect(served.stored.get('sandbox_1')).toMatchObject({
        current: 'open',
        hostMissedSince: now,
      });
      await expect(served.service.readyOn('sandbox_1')).resolves.toBeNull();
    });

    it('decides again when a run let go of it meanwhile', async () => {
      const served = missing(placed('sandbox_1'));
      meanwhile(served, () => {
        const held = served.stored.get('sandbox_1');
        if (held) {
          served.stored.set(
            'sandbox_1',
            held.releaseRun(RunId.of('run_1'), later(1_000)),
          );
        }
      });

      await served.service.drainIdle(later(2_000));

      expect(served.stored.get('sandbox_1')?.current).toBe('gone');
    });

    it('decides again when its host came back meanwhile', async () => {
      const served = missing(placed('sandbox_1'));
      const now = later(2_000);
      meanwhile(served, () => {
        served.hosts.set(HOST, aHost({ id: HostId.of(HOST), at: now }));
      });

      await served.service.drainIdle(now);

      expect(served.stored.get('sandbox_1')).toMatchObject({
        current: 'open',
        hostMissedSince: null,
      });
    });
  });
  describe('the archive of a run after it reported its turn', () => {
    it('holds the sandbox for the run in it, so the key stays live and no next run comes in until released', async () => {
      const { service, stored } = serving({ known: [placed('sandbox_1')] });

      await expect(
        service.holdArchive('sandbox_1', 'run_9', 1, later(500)),
      ).resolves.toBe(false);
      await expect(
        service.holdArchive('sandbox_9', 'run_1', 1, later(500)),
      ).resolves.toBe(false);
      await expect(
        service.holdArchive('sandbox_1', 'run_1', 1, later(500)),
      ).resolves.toBe(true);

      await service.releaseRun('run_1', later(1_000));

      expect(stored.get('sandbox_1')?.isIdle).toBe(false);
      await expect(service.takingRuns('sandbox_1', HOST)).resolves.toBeNull();
      await expect(
        service.liveKeysIn(WORKSPACE.value, later(2_000)),
      ).resolves.toEqual(['task-task_1']);
      await expect(
        service.archivedAttemptOf('sandbox_1', 'run_1', later(2_000)),
      ).resolves.toBe(1);
      await expect(
        service.archivedAttemptOf('sandbox_1', 'run_2', later(2_000)),
      ).resolves.toBeNull();
      await expect(
        service.archivedAttemptOf(
          'sandbox_1',
          'run_1',
          later(500 + ARCHIVE_LEASE_MS),
        ),
      ).resolves.toBeNull();
      await expect(
        service.holdArchive('sandbox_1', 'run_1', 2, later(10_000)),
      ).resolves.toBe(false);
      await expect(
        service.renewArchive('sandbox_1', 'run_1', 2, later(10_000)),
      ).resolves.toBe(false);
      await expect(
        service.renewArchive('sandbox_1', 'run_1', 1, later(10_000)),
      ).resolves.toBe(true);

      await service.releaseArchive('sandbox_1', 'run_1', 1, later(15_000));

      expect(stored.get('sandbox_1')?.idleSince).toEqual(later(15_000));
      await expect(service.takingRuns('sandbox_1', HOST)).resolves.toEqual({
        id: 'sandbox_1',
        workspaceId: WORKSPACE.value,
        key: 'task-task_1',
      });
    });

    it('keeps a sandbox a retiring run drains off its host’s drain list until the archive releases it', async () => {
      const { service } = serving({
        known: [placed('sandbox_1')],
        now: later(2_000),
      });
      const host = aHost({ id: HostId.of(HOST), sandboxes: ['sandbox_1'] });

      await service.holdArchive('sandbox_1', 'run_1', 1, later(500));
      await service.retireRun('run_1', later(1_000));

      await expect(service.toDrainOn(host)).resolves.toEqual([]);
      await expect(
        service.liveKeysIn(WORKSPACE.value, later(2_000)),
      ).resolves.toEqual(['task-task_1']);

      await service.releaseArchive('sandbox_1', 'run_1', 1, later(15_000));

      await expect(service.toDrainOn(host)).resolves.toEqual(['sandbox_1']);
    });

    it('drops an archive lease nobody renewed, and the sandbox takes runs again', async () => {
      const due = later(500 + ARCHIVE_LEASE_MS);
      const { service, stored } = serving({
        known: [
          placed('sandbox_1')
            .holdArchiveOf(RunId.of('run_1'), 1, later(500))
            .releaseRun(RunId.of('run_1'), later(1_000)),
        ],
        now: due,
      });

      await service.drainIdle(later(500 + ARCHIVE_LEASE_MS - 1));
      expect(stored.get('sandbox_1')?.holdsArchiveOf(RunId.of('run_1'))).toBe(
        true,
      );

      await service.drainIdle(due);

      expect(stored.get('sandbox_1')?.holdsArchiveOf(RunId.of('run_1'))).toBe(
        false,
      );
      expect(stored.get('sandbox_1')?.idleSince).toEqual(due);
    });
  });

  describe('a sandbox requested with no run', () => {
    const requested = (id = 'sandbox_r', key = 'task-task_1') =>
      Sandbox.request({
        id: SandboxId.of(id),
        workspaceId: WORKSPACE,
        key: SandboxKey.of(key),
        at: STARTED_AT,
      });

    it('starts on no host and waits to be claimed', async () => {
      const { stored, service } = serving();

      const opened = await service.open(
        WORKSPACE.value,
        'task-task_1',
        STARTED_AT,
      );

      expect(opened).toEqual({ id: 'sandbox_new_1', state: 'starting' });
      expect(stored.get(opened.id)?.isRequested).toBe(true);
      await expect(service.requestedIn(WORKSPACE.value)).resolves.toEqual([
        { id: 'sandbox_new_1', key: 'task-task_1' },
      ]);
    });

    it('is the live sandbox of the key when one is open', async () => {
      const { stored, service } = serving({
        known: [placed('sandbox_1')],
      });

      await expect(
        service.open(WORKSPACE.value, 'task-task_1', later(1_000)),
      ).resolves.toEqual({ id: 'sandbox_1', state: 'ready' });
      expect(stored.size).toBe(1);
    });

    it('is asked for only once while it waits', async () => {
      const { stored, service } = serving();

      const first = await service.open(
        WORKSPACE.value,
        'task-task_1',
        STARTED_AT,
      );
      const second = await service.open(
        WORKSPACE.value,
        'task-task_1',
        later(1_000),
      );

      expect(second.id).toBe(first.id);
      expect(stored.size).toBe(1);
    });

    it('starts on the host that claims it, with a token of its own', async () => {
      const { stored, service } = serving({ known: [requested()] });

      const started = await service.startRequested(
        'sandbox_r',
        HOST,
        later(5_000),
      );

      expect(started?.id).toBe('sandbox_r');
      const sandbox = stored.get('sandbox_r');
      expect(sandbox?.hostId?.value).toBe(HOST);
      expect(sandbox?.startedAt).toEqual(later(5_000));
      expect(sandbox?.idleSince).toEqual(later(5_000));
      expect(
        sandbox?.tokenHash?.equals(tokenHashOf(started?.token ?? '')),
      ).toBe(true);
      await expect(
        service.startRequested('sandbox_r', OTHER_HOST, later(6_000)),
      ).resolves.toBeNull();
      await expect(service.requestedIn(WORKSPACE.value)).resolves.toEqual([]);
    });

    it('records the store and base of the host’s pool when it starts, and tells the host', async () => {
      const { stored, service } = serving({
        known: [requested()],
        workingCopies: KEPT,
      });

      const started = await service.startRequested(
        'sandbox_r',
        HOST,
        later(5_000),
      );

      expect(started?.workingCopies).toEqual({
        store: 's3://team-a',
        base: 'base-v1',
      });
      expect(stored.get('sandbox_r')?.workingCopies?.equals(KEPT)).toBe(true);
    });

    it('is taken by the next run of its key, on the host that claims the run', async () => {
      const { stored, service } = serving({ known: [requested()] });

      const started = theSandbox(
        await service.holdForRun(forRun('run_2'), later(5_000)),
      );

      expect(started.id).toBe('sandbox_r');
      expect(stored.get('sandbox_r')?.holdsRun(RunId.of('run_2'))).toBe(true);
      expect(stored.get('sandbox_r')?.hostId?.value).toBe(HOST);
      expect(stored.size).toBe(1);
    });

    it('is gone when no host claims it within the grace', async () => {
      const { stored, service } = serving({ known: [requested()] });

      await service.drainIdle(later(GRACE_MS - 1));
      expect(stored.get('sandbox_r')?.current).toBe('open');

      await service.drainIdle(later(GRACE_MS));
      expect(stored.get('sandbox_r')?.current).toBe('gone');
    });

    it('is not lost while it waits for a host', async () => {
      const { stored, service } = serving({ known: [requested()] });

      await service.drainIdle(later(1_000));

      expect(stored.get('sandbox_r')?.current).toBe('open');
    });
  });

  describe('a warm sandbox', () => {
    const warmRequested = () =>
      Sandbox.requestWarm({
        id: SandboxId.of('sandbox_w'),
        workspaceId: WORKSPACE,
        warm: WarmPart.of({
          lineId: LineId.of('line_1'),
          placement: RunnerPlacement.of(['gpu']),
          checkouts: [{ path: 'widgets', setup: 'npm ci' }],
          fingerprint: 'fingerprint_1',
        }),
        at: STARTED_AT,
      });
    const GPU = RunnerOffer.of(['gpu']);

    it('is listed as requested and starts on a host whose offer fits, with the repositories to clone', async () => {
      const { stored, service } = serving({ known: [warmRequested()] });

      expect(await service.requestedWarmIn(WORKSPACE.value)).toEqual([
        'sandbox_w',
      ]);
      expect(
        await service.startWarm(
          'sandbox_w',
          HOST,
          RunnerOffer.of(['cpu']),
          STARTED_AT,
        ),
      ).toBeNull();

      const started = await service.startWarm(
        'sandbox_w',
        HOST,
        GPU,
        STARTED_AT,
      );

      expect(started).toEqual({
        id: 'sandbox_w',
        token: expect.any(String) as unknown,
        workingCopies: null,
        warm: {
          line: 'line_1',
          checkouts: [{ path: 'widgets', setup: 'npm ci' }],
          base: null,
        },
      });
      expect(stored.get('sandbox_w')?.isOn(HostId.of(HOST))).toBe(true);
      expect(await service.requestedWarmIn(WORKSPACE.value)).toEqual([]);
    });

    it('records the store and base of the host’s pool when it starts, and tells the host', async () => {
      const { stored, service } = serving({
        known: [warmRequested()],
        workingCopies: KEPT,
      });

      const started = await service.startWarm(
        'sandbox_w',
        HOST,
        GPU,
        STARTED_AT,
      );

      expect(started?.workingCopies).toEqual({
        store: 's3://team-a',
        base: 'base-v1',
      });
      expect(stored.get('sandbox_w')?.workingCopies?.equals(KEPT)).toBe(true);
    });

    it('takes runs for its line once its host reports it, and a first run adopts it', async () => {
      const { stored, service } = serving({
        known: [warmRequested()],
        reported: ['sandbox_w'],
      });
      await service.startWarm('sandbox_w', HOST, GPU, STARTED_AT);

      expect(await service.takingRuns('sandbox_w', HOST)).toEqual({
        id: 'sandbox_w',
        workspaceId: WORKSPACE.value,
        warmFor: 'line_1',
        fingerprint: 'fingerprint_1',
      });
      expect(await service.readyWarmIn(WORKSPACE.value, STARTED_AT)).toEqual([
        { id: 'sandbox_w', line: 'line_1', fingerprint: 'fingerprint_1' },
      ]);

      expect(
        await service.adoptForRun(
          'sandbox_w',
          forRun('run_1', 'work/task-task_1'),
          STARTED_AT,
        ),
      ).toBe(true);
      expect(stored.get('sandbox_w')?.key?.value).toBe('work/task-task_1');
      expect(stored.get('sandbox_w')?.isWarm).toBe(false);
      expect(await service.takingRuns('sandbox_w', HOST)).toBeNull();
      expect(await service.readyWarmIn(WORKSPACE.value, STARTED_AT)).toEqual(
        [],
      );
    });

    it('is not adopted, and stays warm, by a run whose key another open sandbox has', async () => {
      const { stored, service } = serving({
        known: [
          warmRequested(),
          placed('sandbox_k', { key: 'work/task-task_1' }),
        ],
        reported: ['sandbox_w', 'sandbox_k'],
      });
      await service.startWarm('sandbox_w', HOST, GPU, STARTED_AT);

      expect(
        await service.adoptForRun(
          'sandbox_w',
          forRun('run_2', 'work/task-task_1'),
          STARTED_AT,
        ),
      ).toBe(false);
      expect(stored.get('sandbox_w')?.isWarm).toBe(true);
    });

    it('takes no run before its host reports it', async () => {
      const { service } = serving({ known: [warmRequested()], reported: [] });
      await service.startWarm('sandbox_w', HOST, GPU, STARTED_AT);

      expect(await service.takingRuns('sandbox_w', HOST)).toBeNull();
      expect(
        await service.adoptForRun('sandbox_w', forRun('run_1'), STARTED_AT),
      ).toBe(false);
    });
  });

  describe('a sandbox token', () => {
    it('authenticates its live sandbox only', async () => {
      const { service } = serving();
      const { id, token } = theSandbox(
        await service.holdForRun(forRun('run_1'), STARTED_AT),
      );

      await expect(service.authenticate(token)).resolves.toEqual({
        id,
        workspaceId: WORKSPACE.value,
        key: 'task-task_1',
        open: true,
      });
      await expect(service.authenticate('stolen')).resolves.toBeNull();
      await expect(service.authenticate(undefined)).resolves.toBeNull();
    });

    it('stops working once its sandbox is gone', async () => {
      const { stored, service } = serving();
      const { id, token } = theSandbox(
        await service.holdForRun(forRun('run_1'), STARTED_AT),
      );
      const sandbox = stored.get(id);
      if (sandbox) {
        stored.set(id, sandbox.lost(later(1_000)));
      }

      await expect(service.authenticate(token)).resolves.toBeNull();
    });
  });

  it('drains a ready sandbox that cannot take the run its key queued', async () => {
    const { stored, service } = serving({
      known: [placed('sandbox_1').releaseRun(RunId.of('run_1'), later(1_000))],
    });

    await service.drain('sandbox_1');

    expect(stored.get('sandbox_1')?.current).toBe('draining');
  });

  describe('an editor connection', () => {
    const idleReady = () =>
      placed('sandbox_e').releaseRun(RunId.of('run_1'), later(0));

    it('holds an open sandbox and renews its lease, and says what state the sandbox is in', async () => {
      const { stored, service } = serving({ known: [idleReady()] });

      expect(
        await service.holdAttached('sandbox_e', editor('conn_1'), later(1_000)),
      ).toEqual({ open: true, ready: true });
      expect(
        await service.holdAttached(
          'sandbox_e',
          editor('conn_1'),
          later(31_000),
        ),
      ).toEqual({ open: true, ready: true });

      const held = stored.get('sandbox_e');
      expect(
        held?.leases.map((each) => [each.holder.kind, each.holder.id]),
      ).toEqual([['editor', 'conn_1']]);
      expect(held?.leases[0]?.renewedAt).toEqual(later(31_000));
      expect(await service.stateOf('sandbox_e')).toEqual({
        open: true,
        ready: true,
      });
      expect(service.renewEvery()).toBeLessThan(ATTACHED_LEASE_MS);
    });

    it('holds no sandbox that drains, is gone or unknown', async () => {
      const { service } = serving({ known: [idleReady().drain()] });

      expect(
        await service.holdAttached('sandbox_e', editor('conn_1'), later(1)),
      ).toBeNull();
      expect(
        await service.holdAttached('sandbox_none', editor('conn_1'), later(1)),
      ).toBeNull();
      expect(await service.stateOf('sandbox_none')).toBeNull();
    });

    it('admits a holder only while its editor lease is live', async () => {
      const { service } = serving({ known: [idleReady()] });
      await service.holdAttached('sandbox_e', editor('conn_1'), later(1_000));

      expect(
        await service.heldBy('sandbox_e', editor('conn_1'), later(2_000)),
      ).toBe(true);
      expect(
        await service.heldBy('sandbox_e', editor('conn_2'), later(2_000)),
      ).toBe(false);
      expect(
        await service.heldBy(
          'sandbox_e',
          editor('conn_1'),
          later(1_000 + ATTACHED_LEASE_MS),
        ),
      ).toBe(false);
      expect(
        await service.heldBy('sandbox_none', editor('conn_1'), later(2_000)),
      ).toBe(false);
    });

    it('says an editor holds the open sandbox of a key while any editor lease is live', async () => {
      const { service } = serving({ known: [idleReady()] });

      expect(
        await service.heldByAnEditor('ws_1', 'task-task_1', later(1_000)),
      ).toBe(false);

      await service.holdAttached('sandbox_e', editor('conn_1'), later(1_000));

      expect(
        await service.heldByAnEditor('ws_1', 'task-task_1', later(2_000)),
      ).toBe(true);
      expect(
        await service.heldByAnEditor('ws_2', 'task-task_1', later(2_000)),
      ).toBe(false);
      expect(
        await service.heldByAnEditor('ws_1', 'task-task_9', later(2_000)),
      ).toBe(false);
      expect(
        await service.heldByAnEditor(
          'ws_1',
          'task-task_1',
          later(1_000 + ATTACHED_LEASE_MS),
        ),
      ).toBe(false);
    });

    it('keeps the sandbox past the grace while it holds it, and the grace starts again once it leaves', async () => {
      const { stored, service } = serving({ known: [idleReady()] });
      await service.holdAttached('sandbox_e', editor('conn_1'), later(1_000));

      await service.holdAttached(
        'sandbox_e',
        editor('conn_1'),
        later(GRACE_MS * 2),
      );
      await service.drainIdle(later(GRACE_MS * 2));
      expect(stored.get('sandbox_e')?.current).toBe('open');

      await service.releaseAttached(
        'sandbox_e',
        editor('conn_1'),
        later(GRACE_MS * 2),
      );
      await service.drainIdle(later(GRACE_MS * 3 - 1));
      expect(stored.get('sandbox_e')?.current).toBe('open');
      await service.drainIdle(later(GRACE_MS * 3));
      expect(stored.get('sandbox_e')?.current).toBe('draining');
    });

    it('lets go of a holder that left, and of no other, while others keep changing the sandbox', async () => {
      const { stored, sandboxes, service } = serving({ known: [idleReady()] });
      await service.holdAttached('sandbox_e', editor('left'), later(1_000));
      await service.holdAttached('sandbox_e', editor('stays'), later(1_000));
      const saves = sandboxes.save.mock.calls.length;
      const save = sandboxes.save.getMockImplementation();
      sandboxes.save.mockImplementation(async (sandbox) => {
        if (sandboxes.save.mock.calls.length <= saves + 10) {
          throw new SandboxVersionConflictError('sandbox_e');
        }
        await save?.(sandbox);
      });

      await service.releaseAttached('sandbox_e', editor('left'), later(2_000));

      expect(
        stored.get('sandbox_e')?.leases.map((each) => each.holder.id),
      ).toEqual(['stays']);
    });

    it('does not try for ever to let go of a holder that left', async () => {
      const { sandboxes, service } = serving({ known: [idleReady()] });
      await service.holdAttached('sandbox_e', editor('left'), later(1_000));
      const saves = sandboxes.save.mock.calls.length;
      sandboxes.save.mockImplementation(async () => {
        if (sandboxes.save.mock.calls.length > saves + 100) {
          throw new Error('it tried more than 100 times');
        }
        throw new SandboxVersionConflictError('sandbox_e');
      });

      await expect(
        service.releaseAttached('sandbox_e', editor('left'), later(2_000)),
      ).rejects.toThrow(SandboxVersionConflictError);
    });

    it('names the host of a ready sandbox only, so an editor joins its stream there', async () => {
      const { service } = serving({
        known: [
          idleReady(),
          placed('sandbox_s', { key: 'chat-chat_1' }),
          placed('sandbox_d', { key: 'chat-chat_2' }).drain(),
        ],
        reported: ['sandbox_e', 'sandbox_d'],
      });

      expect(await service.readyOn('sandbox_e')).toBe(HOST);
      expect(await service.readyOn('sandbox_s')).toBeNull();
      expect(await service.readyOn('sandbox_d')).toBeNull();
      expect(await service.readyOn('sandbox_none')).toBeNull();
    });
  });
});
