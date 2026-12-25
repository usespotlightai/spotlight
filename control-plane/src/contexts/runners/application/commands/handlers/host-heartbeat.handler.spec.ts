import { HostHeartbeatHandler } from '@runners/application/commands/handlers/host-heartbeat.handler';
import {
  HostHeartbeatCommand,
  type ReportedHost,
} from '@runners/application/commands/host.commands';
import type {
  AuthenticatedHost,
  HostCredentials,
  RunnerAuthenticatorPort,
} from '@runners/application/ports/runner-authenticator.port';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import { HostOutage } from '@runners/domain/aggregates/host-outage.aggregate';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aHost,
  aPullPool,
  aTrust,
  HOST_ID,
  POOL_ID,
  STARTED_AT,
  storedHosts,
  TRUST_ID,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  aSandbox,
  aWarmSandboxOn,
  DRAIN_POLICY,
  sandboxTokens,
  storedSandboxes,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import type { HostOutageRepository } from '@runners/domain/repositories/host-outage.repository';
import { aNamedHost } from '@runners/domain/services/host-outages.fake-spec';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostOutageId } from '@runners/domain/value-objects/host-outage-id.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const HOST = HOST_ID.value;

const WORKSPACE = WorkspaceId.of('ws_1');

const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);

const REPORT: ReportedHost = {
  name: 'build-box',
  release: '0.9.0',
  containerRuntime: 'docker',
  capacity: 4,
  running: [],
  images: [
    {
      image: 'ghcr.io/acme/runner:main',
      isDefault: true,
      harnesses: [{ id: 'claude-code', models: [], version: '2.1.0' }],
    },
  ],
};

const aWarmSandbox = (id: string): Sandbox =>
  aWarmSandboxOn(aHost({ at: STARTED_AT }), id);

const CREDENTIAL: HostCredentials = { bearer: 'pool-token', trust: undefined };

const authenticatedThrough = (
  holder: RunnerPool | RunnerTrust,
): AuthenticatedHost => ({
  source: CredentialSource.ofId(holder.id),
  workspaceId: holder.workspaceId,
  offer: RunnerOffer.none(),
  workingCopies: null,
});

const reporting = (
  input: {
    authenticated?: RunnerPool | RunnerTrust | null;
    known?: RunnerHost;
    others?: RunnerHost[];
    sandboxes?: Sandbox[];
    outage?: HostOutage;
  } = {},
) => {
  const placed = storedSandboxes(
    {
      silentHosts: () => (stored.get(HOST)?.isOnlineAt(now) ? [] : [HOST]),
    },
    ...(input.sandboxes ?? []),
  );
  const { stored, hosts } = storedHosts(
    ...(input.known ? [input.known] : []),
    ...(input.others ?? []),
  );
  const outages = { open: input.outage ?? null };
  const ended: DomainEvent[] = [];
  const locked: CredentialSource[] = [];
  let now = STARTED_AT;
  let authenticated =
    input.authenticated === undefined ? aPullPool() : input.authenticated;
  const authenticate = vi.fn(async () =>
    authenticated ? authenticatedThrough(authenticated) : null,
  );

  const upkeep = new Sandboxes(
    placed.sandboxes,
    hosts,
    placed.placements,
    DRAIN_POLICY,
    { generate: () => 'sandbox_new' },
    sandboxTokens(),
    partial<ClockPort>({ now: () => now }),
    partial<LoggerPort>({ info: vi.fn() }),
    { of: async () => null, exists: async () => true },
    entriesApart(() => now).apart,
  );
  const handler = new HostHeartbeatHandler(
    { authenticate } satisfies RunnerAuthenticatorPort,
    hosts,
    upkeep,
    partial<HostOutageRepository>({
      ofSource: async (source) =>
        outages.open?.source.equals(source) ? outages.open : null,
      remove: async (outage) => {
        outages.open = null;
        ended.push(...outage.pullEvents());
      },
    }),
    {
      holding: async (source, work) => {
        locked.push(source);
        return work();
      },
    },
    partial<ClockPort>({ now: () => now }),
  );

  return {
    stored,
    hosts,
    outages,
    ended,
    locked,
    placed: placed.stored,
    drainIdle: () => upkeep.drainIdle(now),
    loseAllOn: () => upkeep.loseAllOn(HOST_ID, now),
    sandboxes: placed.sandboxes,
    authenticate,
    at: (ms: number) => {
      now = later(ms);
    },
    authenticateThrough: (holder: RunnerPool | RunnerTrust) => {
      authenticated = holder;
    },
    report: (
      report: Partial<ReportedHost> = {},
      credential = CREDENTIAL,
      bootId = 'boot_1',
      sandboxes: string[] = [],
      stopping = false,
    ) =>
      handler.execute(
        new HostHeartbeatCommand(
          credential,
          HOST,
          bootId,
          { ...REPORT, ...report },
          sandboxes,
          stopping,
        ),
      ),
  };
};

const anOutageOf = (holder: RunnerPool | RunnerTrust): HostOutage => {
  const outage = HostOutage.raise({
    id: HostOutageId.of('outage_1'),
    workspaceId: holder.workspaceId,
    outage: {
      source: CredentialSource.ofId(holder.id),
      hosts: ['build-box'],
      since: STARTED_AT,
    },
    sourceKey: 'default',
    at: later(120_000),
  });
  outage.pullEvents();

  return outage;
};

describe('HostHeartbeatHandler', () => {
  it('does not accept a host no pool or trust accepts, and stores nothing of it', async () => {
    const { report, hosts, authenticate } = reporting({ authenticated: null });

    await expect(
      report({}, { bearer: 'stolen', trust: 'trust_1' }),
    ).resolves.toEqual({
      outcome: 'unauthorized',
    });
    expect(authenticate).toHaveBeenCalledWith({
      bearer: 'stolen',
      trust: 'trust_1',
    });
    expect(hosts.add).not.toHaveBeenCalled();
    expect(hosts.save).not.toHaveBeenCalled();
  });

  it('stores a host the first time it reports, in the workspace it authenticated to', async () => {
    const { report, stored } = reporting();

    await expect(report()).resolves.toEqual({
      outcome: 'accepted',
      workspaceId: 'ws_1',
      drain: [],
    });

    const host = stored.get(HOST);

    expect(host?.workspaceId.value).toBe('ws_1');
    expect(host?.source.equals(CredentialSource.ofId(POOL_ID))).toBe(true);
    expect(host?.firstHeartbeatAt).toEqual(STARTED_AT);
    expect(host?.report.images[0]?.image.value).toBe(
      'ghcr.io/acme/runner:main',
    );
    expect(host?.report.images[0]?.harnesses[0]?.version?.value).toBe('2.1.0');
  });

  it('does not bring back a host whose report that it stops arrives after it left', async () => {
    const { report, stored, hosts } = reporting();

    await report();
    const known = stored.get(HOST);
    if (!known) {
      throw new Error('The host is not stored.');
    }
    await hosts.remove(known);
    hosts.add.mockClear();

    await expect(
      report({}, CREDENTIAL, 'boot_1', ['sandbox_1'], true),
    ).resolves.toEqual({
      outcome: 'accepted',
      workspaceId: 'ws_1',
      drain: ['sandbox_1'],
    });
    expect(stored.has(HOST)).toBe(false);
    expect(hosts.add).not.toHaveBeenCalled();
  });

  it('takes a deleted host back when it says that it stops while a run works on it, so that the run can finish', async () => {
    const { report, stored, placed, at, drainIdle } = reporting({
      sandboxes: [
        aSandbox({
          id: 'sandbox_1',
          workspaceId: WORKSPACE,
          hostId: HOST_ID,
          at: STARTED_AT,
        }),
      ],
    });

    at(10_000);
    await drainIdle();
    expect(placed.get('sandbox_1')?.hostMissedSince).not.toBeNull();
    at(20_000);
    await expect(
      report({}, CREDENTIAL, 'boot_1', ['sandbox_1'], true),
    ).resolves.toMatchObject({ drain: [] });
    expect(placed.get('sandbox_1')?.hostMissedSince).toBeNull();
    at(50_000);
    await drainIdle();

    expect(stored.get(HOST)?.isStopping).toBe(true);
    expect(placed.get('sandbox_1')?.current).toBe('open');
  });

  it('does not bring back a host that signs off while its report that it stops arrives, though a run held its sandbox', async () => {
    const { report, stored, hosts, placed, at, loseAllOn } = reporting({
      known: aHost({ at: STARTED_AT, sandboxes: ['sandbox_1'] }),
      sandboxes: [
        aSandbox({
          id: 'sandbox_1',
          workspaceId: WORKSPACE,
          hostId: HOST_ID,
          at: STARTED_AT,
        }),
      ],
    });
    const save = hosts.save.getMockImplementation();
    hosts.save.mockImplementationOnce(async (host) => {
      await loseAllOn();
      stored.delete(HOST);
      await save?.(host);
    });

    at(20_000);
    await report({}, CREDENTIAL, 'boot_1', ['sandbox_1'], true);

    expect(stored.has(HOST)).toBe(false);
    expect(placed.get('sandbox_1')?.current).toBe('gone');
    expect(placed.get('sandbox_1')?.holdsRun(RunId.of('run_1'))).toBe(true);
  });

  it('keeps a host it knows when the host reports that it stops', async () => {
    const { report, stored, at } = reporting();

    await report();
    at(30_000);
    await report({}, CREDENTIAL, 'boot_1', [], true);

    expect(stored.get(HOST)?.isStopping).toBe(true);
    expect(stored.get(HOST)?.lastHeartbeatAt).toEqual(later(30_000));
  });

  it('takes a later heartbeat as what the host is now, at that time', async () => {
    const { report, stored, at } = reporting();

    await report();
    at(30_000);
    await report({ running: ['runner_1'] });

    const host = stored.get(HOST);

    expect(host?.firstHeartbeatAt).toEqual(STARTED_AT);
    expect(host?.lastHeartbeatAt).toEqual(later(30_000));
    expect(host?.version).toBe(1);
    expect(host?.report.running.map((each) => each.value)).toEqual([
      'runner_1',
    ]);
  });

  it('keeps a host online since the first heartbeat of the boot it restarted in', async () => {
    const { report, stored, at } = reporting();

    await report();
    at(30_000);
    await report();

    expect(stored.get(HOST)?.onlineSince).toEqual(STARTED_AT);

    at(45_000);
    await report({}, CREDENTIAL, 'boot_2');

    expect(stored.get(HOST)?.bootId.value).toBe('boot_2');
    expect(stored.get(HOST)?.onlineSince).toEqual(later(45_000));
  });

  it('does not accept a host that reports through another pool or trust while it is still online through the first', async () => {
    const { report, stored, authenticateThrough, at } = reporting();

    await report();
    authenticateThrough(aTrust());
    at(89_999);

    await expect(report()).resolves.toEqual({ outcome: 'host-in-use' });
    expect(
      stored.get(HOST)?.source.equals(CredentialSource.ofId(POOL_ID)),
    ).toBe(true);
  });

  it('takes over a host id that is offline through another pool or trust', async () => {
    const { report, stored, at } = reporting({
      authenticated: aTrust(),
      known: aHost({ through: aPullPool() }),
    });

    at(90_000);

    await expect(report()).resolves.toEqual({
      outcome: 'accepted',
      workspaceId: 'ws_1',
      drain: [],
    });

    const host = stored.get(HOST);

    expect(host?.source.equals(CredentialSource.ofId(TRUST_ID))).toBe(true);
    expect(host?.firstHeartbeatAt).toEqual(later(90_000));
    expect(host?.lastHeartbeatAt).toEqual(later(90_000));
  });

  it('ends the outage of the pool or trust that its last host moved away from, under the lock of that one', async () => {
    for (const [from, to] of [
      [aPullPool(), aTrust()],
      [aTrust(), aPullPool()],
    ] as const) {
      const { report, outages, ended, locked, at } = reporting({
        authenticated: to,
        known: aHost({ through: from }),
        others: [aNamedHost('broken-host', { through: from, harnesses: [] })],
        outage: anOutageOf(from),
      });

      at(180_000);
      await report();

      expect(outages.open).toBeNull();
      expect(ended).toEqual([
        expect.objectContaining({
          kind: 'host-outage.ended',
          at: later(180_000),
        }),
      ]);
      expect(locked).toEqual([CredentialSource.ofId(from.id)]);
    }
  });

  it('keeps the outage while another offline host that can work is left where the host moved away from', async () => {
    const { report, outages, at } = reporting({
      authenticated: aTrust(),
      known: aHost(),
      others: [aNamedHost('spare-host')],
      outage: anOutageOf(aPullPool()),
    });

    at(180_000);
    await report();

    expect(outages.open).not.toBeNull();
  });

  it('looks at no outage when the host reports through the same pool or trust', async () => {
    const { report, outages, locked, at } = reporting({
      known: aHost(),
      outage: anOutageOf(aPullPool()),
    });

    at(180_000);
    await report();

    expect(outages.open).not.toBeNull();
    expect(locked).toEqual([]);
  });

  it('answers which reported sandboxes to drain, keeps what the host reports, and writes no sandbox', async () => {
    const { report, placed, sandboxes, stored, at } = reporting({
      sandboxes: [
        aSandbox({
          id: 'sandbox_1',
          workspaceId: WORKSPACE,
          hostId: HOST_ID,
          at: STARTED_AT,
        }),
        aSandbox({
          id: 'sandbox_2',
          key: 'chat-chat_1',
          workspaceId: WORKSPACE,
          hostId: HOST_ID,
          at: STARTED_AT,
        }).drain(),
      ],
    });

    at(20_000);

    await expect(
      report({}, CREDENTIAL, 'boot_1', ['sandbox_1', 'sandbox_2', 'sandbox_9']),
    ).resolves.toEqual({
      outcome: 'accepted',
      workspaceId: 'ws_1',
      drain: ['sandbox_2', 'sandbox_9'],
    });
    const reported = stored.get(HOST) ?? null;
    expect(
      placed
        .get('sandbox_1')
        ?.isReadyOn(reported, reported?.lastHeartbeatAt ?? STARTED_AT),
    ).toBe(true);

    at(40_000);
    await report({}, CREDENTIAL, 'boot_1', ['sandbox_1']);

    expect(stored.get(HOST)?.reportsSandbox(SandboxId.of('sandbox_2'))).toBe(
      false,
    );
    expect(placed.get('sandbox_2')?.current).toBe('draining');
    expect(sandboxes.save).not.toHaveBeenCalled();
  });

  it('answers to drain the idle sandboxes of a host that stops, and keeps those a run holds', async () => {
    const { report, at } = reporting({
      sandboxes: [
        aSandbox({
          id: 'sandbox_1',
          workspaceId: WORKSPACE,
          hostId: HOST_ID,
          at: STARTED_AT,
        }),
        aSandbox({
          id: 'sandbox_2',
          key: 'chat-chat_1',
          workspaceId: WORKSPACE,
          hostId: HOST_ID,
          at: STARTED_AT,
        }).releaseRun(RunId.of('run_1'), STARTED_AT),
      ],
    });

    at(20_000);

    await expect(
      report({}, CREDENTIAL, 'boot_1', ['sandbox_1', 'sandbox_2'], true),
    ).resolves.toMatchObject({ drain: ['sandbox_2'] });
    at(30_000);
    await expect(
      report({}, CREDENTIAL, 'boot_1', ['sandbox_1', 'sandbox_2'], false),
    ).resolves.toMatchObject({ drain: [] });
  });

  it('drains the warm sandboxes of a host that stops before it stores that the host dropped them, so that none counts as lost after a quick restart', async () => {
    const { report, at, hosts, placed } = reporting({
      sandboxes: [aWarmSandbox('sandbox_1')],
    });
    at(20_000);
    await report({}, CREDENTIAL, 'boot_1', ['sandbox_1']);
    const stagesAtSave: (string | undefined)[] = [];
    const save = hosts.save.getMockImplementation();
    hosts.save.mockImplementation(async (host) => {
      stagesAtSave.push(placed.get('sandbox_1')?.current);
      await save?.(host);
    });

    at(40_000);
    await report({}, CREDENTIAL, 'boot_1', [], true);
    at(45_000);
    await report({}, CREDENTIAL, 'boot_2', [], false);

    expect(stagesAtSave).toEqual(['draining', 'draining']);
    expect(
      placed.get('sandbox_1')?.droppedBy(HOST_ID, later(46_000)).lostWhileWarm,
    ).toBe(false);
  });

  it('keeps the warm sandboxes of a host that does not stop', async () => {
    const { report, at, placed, sandboxes } = reporting({
      sandboxes: [aWarmSandbox('sandbox_1')],
    });
    at(20_000);
    await report({}, CREDENTIAL, 'boot_1', ['sandbox_1']);
    at(40_000);
    await report({}, CREDENTIAL, 'boot_1', []);

    expect(placed.get('sandbox_1')?.isWarm).toBe(true);
    expect(sandboxes.save).not.toHaveBeenCalled();
  });

  it('does not touch sandboxes when it does not accept the host', async () => {
    const { report, placed } = reporting({
      authenticated: null,
      sandboxes: [
        aSandbox({
          id: 'sandbox_1',
          workspaceId: WORKSPACE,
          hostId: HOST_ID,
          at: STARTED_AT,
        }),
      ],
    });

    await report();

    expect(placed.get('sandbox_1')?.current).toBe('open');
  });

  it('rejects a heartbeat it cannot read, or one with no boot id, as invalid', async () => {
    const { report, hosts } = reporting();

    await expect(report({ capacity: 0 })).rejects.toThrow(ApplicationError);
    await expect(report({ capacity: 0 })).rejects.toMatchObject({
      kind: 'invalid',
    });
    await expect(report({}, CREDENTIAL, '  ')).rejects.toMatchObject({
      kind: 'invalid',
    });
    expect(hosts.add).not.toHaveBeenCalled();
    expect(hosts.save).not.toHaveBeenCalled();
  });
});
