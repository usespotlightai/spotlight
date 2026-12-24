import type { AttachedSandboxesPort } from '@runners/application/ports/attached-sandboxes.port';
import type {
  SandboxTunnelsPort,
  ServerStartAnswer,
} from '@runners/application/ports/sandbox-tunnels.port';
import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { KeptServers } from '@runners/domain/aggregates/kept-servers.aggregate';
import { storedKeptServers } from '@runners/domain/aggregates/kept-servers.fake-spec';
import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { KeptServersVersionConflictError } from '@runners/domain/exceptions/kept-servers-version-conflict.error';
import { NoKeptServerOnPortError } from '@runners/domain/exceptions/no-kept-server-on-port.error';
import { SandboxHasNoKeyError } from '@runners/domain/exceptions/sandbox-has-no-key.error';
import { SandboxNotRunningError } from '@runners/domain/exceptions/sandbox-not-running.error';
import { SandboxPortsVersionConflictError } from '@runners/domain/exceptions/sandbox-ports-version-conflict.error';
import { ServerDidNotStartError } from '@runners/domain/exceptions/server-did-not-start.error';
import type { KeptServersRepository } from '@runners/domain/repositories/kept-servers.repository';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { KeptServer } from '@runners/domain/value-objects/kept-server.vo';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const VITE = {
  port: 5173,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'vite'],
  cwd: '/workspace',
  title: null,
};

const stored = () =>
  SandboxPorts.rehydrate({
    sandboxId: SandboxId.of('sandbox_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    ports: [ListeningPort.of(VITE)],
    version: 3,
  });

const keptOf = (
  server: typeof VITE & { label?: string | null },
  sandboxId = 'sandbox_1',
): KeptServer => KeptServer.of({ ...server, sandboxId });

const NOW = new Date('2026-12-04T12:00:00Z');

const PREVIEW = { ...VITE, port: 4173, command: ['node', 'vite', 'preview'] };

const keptWith = (...servers: KeptServer[]) =>
  KeptServers.rehydrate({
    workspaceId: WorkspaceId.of('ws_1'),
    key: SandboxKey.of('work/task-task_1'),
    servers,
    version: 2,
  });

const setUp = (
  input: {
    key?: string | null;
    open?: boolean;
    openAfter?: boolean;
    retiring?: readonly boolean[];
    found?: SandboxPorts | null;
    conflicts?: number;
    kept?: readonly KeptServer[];
    keptConflicts?: number;
    sandboxOpen?: boolean;
    hostId?: string | null;
    answer?: ServerStartAnswer | null;
  } = {},
) => {
  let keptConflicts = input.keptConflicts ?? 0;
  let conflicts = input.conflicts ?? 0;
  const authenticated = partial<SandboxesPort>({
    authenticate: vi.fn(async () => ({
      id: 'sandbox_1',
      workspaceId: 'ws_1',
      key: input.key === undefined ? 'work/task-task_1' : input.key,
      open: input.open ?? true,
    })),
  });
  const retiring = [...(input.retiring ?? [])];
  const sandboxes = {
    find: vi.fn(async () => {
      const isRetiring = retiring.shift() ?? false;
      const isOpen = input.openAfter ?? input.open ?? true;

      return partial<Sandbox>({
        isOpen,
        isRetiring,
        keepsServers: isOpen && !isRetiring,
      });
    }),
    openFor: vi.fn(async () =>
      input.sandboxOpen === false
        ? null
        : partial<Sandbox>({ id: SandboxId.of('sandbox_1') }),
    ),
  };
  const reports = {
    find: vi.fn(async () =>
      input.found === undefined ? null : input.found === null ? null : stored(),
    ),
    add: vi.fn(async () => {}),
    save: vi.fn(async () => {}),
    remove: vi.fn(async () => {
      if (conflicts-- > 0) {
        throw new SandboxPortsVersionConflictError('sandbox_1');
      }
    }),
  };
  const kept = {
    find: vi.fn(async () => (input.kept ? keptWith(...input.kept) : null)),
    add: vi.fn(async () => {}),
    save: vi.fn(async () => {
      if (keptConflicts-- > 0) {
        throw new KeptServersVersionConflictError('work/task-task_1');
      }
    }),
    remove: vi.fn(async () => {}),
  };
  const tunnels = {
    startServer: vi.fn(async () =>
      input.answer === undefined
        ? { started: true, running: false, error: null }
        : input.answer,
    ),
  };
  const attached = {
    open: vi.fn(async () => ({ id: 'sandbox_2', state: 'starting' as const })),
    readyOn: vi.fn(async () =>
      input.hostId === undefined ? 'host_1' : input.hostId,
    ),
  };
  const servers = new SandboxServers(
    authenticated,
    partial<SandboxRepository>(sandboxes),
    partial<SandboxPortsRepository>(reports),
    partial<KeptServersRepository>(kept),
    partial<AttachedSandboxesPort>(attached),
    partial<SandboxTunnelsPort>(tunnels),
    partial<ClockPort>({ now: () => NOW }),
  );

  return { servers, sandboxes, reports, kept, tunnels, attached };
};

describe('SandboxServers', () => {
  it('keeps the first report of an open sandbox', async () => {
    const { servers, reports } = setUp();

    expect(await servers.report('sandbox_1', 'token', [VITE])).toBe(true);
    expect(reports.add).toHaveBeenCalledTimes(1);
  });

  it('saves nothing when a report repeats the list', async () => {
    const { servers, reports } = setUp({ found: stored() });

    await servers.report('sandbox_1', 'token', [VITE]);

    expect(reports.save).not.toHaveBeenCalled();
    expect(reports.add).not.toHaveBeenCalled();
  });

  it('ignores a report of a sandbox that is no longer open', async () => {
    const { servers, reports } = setUp({ open: false });

    expect(await servers.report('sandbox_1', 'token', [VITE])).toBe(true);
    expect(reports.add).not.toHaveBeenCalled();
  });

  it('forgets what it wrote when the sandbox stopped being open meanwhile', async () => {
    const { servers, reports } = setUp({ openAfter: false, found: stored() });

    await servers.report('sandbox_1', 'token', [{ ...VITE, port: 6006 }]);

    expect(reports.save).toHaveBeenCalledTimes(1);
    expect(reports.remove).toHaveBeenCalledTimes(1);
  });

  it('refuses a token of another sandbox', async () => {
    const { servers, reports } = setUp();

    expect(await servers.report('sandbox_2', 'token', [VITE])).toBe(false);
    expect(reports.add).not.toHaveBeenCalled();
  });

  it('forgets the report of a sandbox, again after a version conflict', async () => {
    const { servers, reports } = setUp({ found: stored(), conflicts: 1 });

    await servers.forget(SandboxId.of('sandbox_1'));

    expect(reports.remove).toHaveBeenCalledTimes(2);
  });

  it('lists the listening ports of the open sandbox of a key as running, with the label it kept', async () => {
    const { servers } = setUp({
      found: stored(),
      kept: [keptOf({ ...VITE, label: 'Web app' })],
    });

    await expect(
      servers.serversIn('ws_1', 'work/task-task_1'),
    ).resolves.toEqual([{ ...VITE, label: 'Web app', state: 'running' }]);
  });

  it('lists a kept server that does not listen as stopped, also with no open sandbox', async () => {
    const kept = [keptOf(PREVIEW), keptOf(VITE)];

    await expect(
      setUp({ found: stored(), kept }).servers.serversIn(
        'ws_1',
        'work/task-task_1',
      ),
    ).resolves.toEqual([
      { ...VITE, label: null, state: 'running' },
      { ...PREVIEW, label: null, state: 'stopped' },
    ]);
    await expect(
      setUp({ sandboxOpen: false, kept }).servers.serversIn(
        'ws_1',
        'work/task-task_1',
      ),
    ).resolves.toEqual([
      { ...PREVIEW, label: null, state: 'stopped' },
      { ...VITE, label: null, state: 'stopped' },
    ]);
  });

  it('keeps the servers a sandbox reports under its key, again after a version conflict', async () => {
    const first = setUp();

    expect(
      await first.servers.keep('sandbox_1', 'token', [
        { ...VITE, label: 'Web app' },
      ]),
    ).toBe(true);
    expect(first.kept.add).toHaveBeenCalledWith(
      expect.objectContaining({
        servers: [keptOf({ ...VITE, label: 'Web app' })],
      }),
    );

    const again = setUp({
      kept: [keptOf(VITE)],
      keptConflicts: 1,
    });
    await again.servers.keep('sandbox_1', 'token', [
      { ...PREVIEW, label: null },
    ]);
    expect(again.kept.save).toHaveBeenCalledTimes(2);
  });

  it('refuses kept servers with a token of another sandbox', async () => {
    const { servers, kept } = setUp();

    expect(
      await servers.keep('sandbox_2', 'token', [{ ...VITE, label: null }]),
    ).toBe(false);
    expect(kept.add).not.toHaveBeenCalled();
  });

  it('starts a kept server that does not listen through the host of its sandbox', async () => {
    const { servers, tunnels } = setUp({ kept: [keptOf(VITE)] });

    await expect(
      servers.start('ws_1', 'work/task-task_1', VITE.port),
    ).resolves.toBe('started');
    expect(tunnels.startServer).toHaveBeenCalledWith(
      'host_1',
      'sandbox_1',
      VITE.port,
    );
  });

  it('starts nothing while the server listens', async () => {
    const { servers, tunnels } = setUp({
      found: stored(),
      kept: [keptOf(VITE)],
    });

    await expect(
      servers.start('ws_1', 'work/task-task_1', VITE.port),
    ).resolves.toBe('running');
    expect(tunnels.startServer).not.toHaveBeenCalled();
  });

  it('opens a sandbox for the key when none is open, and answers opening', async () => {
    const { servers, attached, tunnels } = setUp({
      kept: [keptOf(VITE, 'sandbox_0')],
      sandboxOpen: false,
    });

    await expect(
      servers.start('ws_1', 'work/task-task_1', VITE.port),
    ).resolves.toBe('opening');
    expect(attached.open).toHaveBeenCalledWith('ws_1', 'work/task-task_1', NOW);
    expect(tunnels.startServer).not.toHaveBeenCalled();
  });

  it('answers opening while the sandbox has no host, or has not kept the server yet', async () => {
    for (const input of [
      { kept: [keptOf(VITE)], hostId: null },
      { kept: [keptOf(VITE, 'sandbox_0')] },
    ]) {
      const { servers, attached, tunnels } = setUp(input);

      await expect(
        servers.start('ws_1', 'work/task-task_1', VITE.port),
      ).resolves.toBe('opening');
      expect(attached.open).not.toHaveBeenCalled();
      expect(tunnels.startServer).not.toHaveBeenCalled();
    }
  });

  it('refuses a port with no kept server, a sandbox that does not answer, and a server that did not start', async () => {
    const kept = [keptOf(VITE)];

    await expect(
      setUp({ kept }).servers.start('ws_1', 'work/task-task_1', 6006),
    ).rejects.toBeInstanceOf(NoKeptServerOnPortError);
    await expect(
      setUp({ kept, answer: null }).servers.start(
        'ws_1',
        'work/task-task_1',
        VITE.port,
      ),
    ).rejects.toBeInstanceOf(SandboxNotRunningError);
    await expect(
      setUp({
        kept,
        answer: { started: false, running: false, error: 'no such file' },
      }).servers.start('ws_1', 'work/task-task_1', VITE.port),
    ).rejects.toBeInstanceOf(ServerDidNotStartError);
  });

  it('lists a server that an earlier sandbox of the key kept as stopped', async () => {
    await expect(
      setUp({
        found: stored(),
        kept: [keptOf(PREVIEW, 'sandbox_0')],
      }).servers.serversIn('ws_1', 'work/task-task_1'),
    ).resolves.toEqual([
      { ...VITE, label: null, state: 'running' },
      { ...PREVIEW, label: null, state: 'stopped' },
    ]);
  });

  it('gives a sandbox the servers that every sandbox of its key kept, and nothing to another token', async () => {
    const { servers } = setUp({
      kept: [keptOf({ ...VITE, label: 'Web app' }, 'sandbox_0')],
    });

    await expect(servers.keptFor('sandbox_1', 'token')).resolves.toEqual([
      { ...VITE, label: 'Web app' },
    ]);
    await expect(servers.keptFor('sandbox_2', 'token')).resolves.toBeNull();
    await expect(
      setUp({ key: null }).servers.keptFor('sandbox_1', 'token'),
    ).resolves.toEqual([]);
  });

  it('keeps nothing for a sandbox with no key, nor for a sandbox that is no longer open', async () => {
    await expect(
      setUp({ key: null }).servers.keep('sandbox_1', 'token', [
        { ...VITE, label: null },
      ]),
    ).rejects.toBeInstanceOf(SandboxHasNoKeyError);

    const closed = setUp({ open: false });
    expect(
      await closed.servers.keep('sandbox_1', 'token', [
        { ...VITE, label: null },
      ]),
    ).toBe(true);
    expect(closed.kept.add).not.toHaveBeenCalled();
  });

  it('keeps nothing for a sandbox that retires, and forgets what it kept when the sandbox retired or drained meanwhile', async () => {
    const retiring = setUp({ retiring: [true] });
    expect(
      await retiring.servers.keep('sandbox_1', 'token', [
        { ...VITE, label: null },
      ]),
    ).toBe(true);
    expect(retiring.kept.add).not.toHaveBeenCalled();

    const meanwhile = setUp({ retiring: [false, true], kept: [keptOf(VITE)] });
    await meanwhile.servers.keep('sandbox_1', 'token', [
      { ...PREVIEW, label: null },
    ]);
    expect(meanwhile.kept.save).toHaveBeenCalled();
    expect(meanwhile.kept.remove).toHaveBeenCalled();

    const drained = setUp({ kept: [keptOf(VITE)] });
    drained.sandboxes.find
      .mockResolvedValueOnce(
        partial<Sandbox>({
          isOpen: true,
          isRetiring: false,
          keepsServers: true,
        }),
      )
      .mockResolvedValueOnce(
        partial<Sandbox>({
          isOpen: false,
          isRetiring: false,
          keepsServers: false,
        }),
      );
    await drained.servers.keep('sandbox_1', 'token', [
      { ...PREVIEW, label: null },
    ]);
    expect(drained.kept.remove).toHaveBeenCalled();
  });

  it('leaves what a sandbox kept before when it reports once more after it closed', async () => {
    const closed = setUp({ openAfter: false, kept: [keptOf(VITE)] });

    await closed.servers.keep('sandbox_1', 'token', [
      { ...PREVIEW, label: null },
    ]);

    expect(closed.kept.save).not.toHaveBeenCalled();
    expect(closed.kept.remove).not.toHaveBeenCalled();
  });

  it.each(['before it writes', 'after it writes'] as const)(
    'leaves what a new sandbox kept when it took the place of the old one while the report of the old one was kept, %s',
    async (moment) => {
      const kept = storedKeptServers();
      let open = 'sandbox_1';
      const servers = new SandboxServers(
        partial<SandboxesPort>({
          authenticate: async (token) => ({
            id: token ?? '',
            workspaceId: 'ws_1',
            key: 'work/task-task_1',
            open: true,
          }),
        }),
        partial<SandboxRepository>({
          find: async (id) =>
            partial<Sandbox>({ keepsServers: id.value === open }),
        }),
        partial<SandboxPortsRepository>({}),
        kept,
        partial<AttachedSandboxesPort>({}),
        partial<SandboxTunnelsPort>({}),
        partial<ClockPort>({}),
      );
      const report = (id: string, server: typeof VITE) =>
        servers.keep(id, id, [{ ...server, label: null }]);
      const replace = async () => {
        open = 'sandbox_2';
        await report('sandbox_2', PREVIEW);
      };
      await report('sandbox_1', VITE);

      const save = kept.save.getMockImplementation();
      kept.save.mockImplementationOnce(async (changed) => {
        if (moment === 'before it writes') {
          await replace();
        }
        await save?.(changed);
        if (moment === 'after it writes') {
          await replace();
        }
      });
      await report('sandbox_1', { ...VITE, port: 6006 });

      await expect(
        servers.keptFor('sandbox_2', 'sandbox_2'),
      ).resolves.toMatchObject([{ port: PREVIEW.port }]);
    },
  );
});
