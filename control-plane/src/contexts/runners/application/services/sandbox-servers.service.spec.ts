import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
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
import { present } from '@shared-kernel/domain/present.fake-spec';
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
    removedAfter?: boolean;
    retiring?: boolean;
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
  const isOpen = input.openAfter ?? input.open ?? true;
  const sandboxes = {
    find: vi.fn(async () =>
      input.removedAfter ? null : partial<Sandbox>({ isOpen }),
    ),
    findToKeepServers: vi.fn(async () =>
      input.removedAfter
        ? null
        : partial<Sandbox>({ keepsServers: isOpen && !input.retiring }),
    ),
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
    add: vi.fn(async (_: KeptServers) => {}),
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
  const steps: string[] = [];
  const transaction = {
    inTransaction: async <T>(work: () => Promise<T>): Promise<T> => {
      steps.push('begins');
      try {
        return await work();
      } finally {
        steps.push('ends');
      }
    },
  };
  const servers = new SandboxServers(
    authenticated,
    partial<SandboxRepository>(sandboxes),
    partial<SandboxPortsRepository>(reports),
    partial<KeptServersRepository>(kept),
    partial<AttachedSandboxesPort>(attached),
    partial<SandboxTunnelsPort>(tunnels),
    transaction,
    partial<ClockPort>({ now: () => NOW }),
    new Sha256ContentHash(),
  );

  return {
    servers,
    sandboxes,
    reports,
    kept,
    tunnels,
    attached,
    steps,
  };
};

describe('SandboxServers', () => {
  it('keeps the first report of an open sandbox', async () => {
    const { servers, reports } = setUp();

    expect(await servers.report('sandbox_1', 'token', [VITE])).toBe(true);
    expect(reports.add).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['one long argument', ['node', '-e', 'x'.repeat(200_000)]],
    ['many arguments', ['node', ...Array.from({ length: 5000 }, () => 'src')]],
  ])(
    'keeps every port of a report when one command has %s',
    async (_, command) => {
      const { servers, reports } = setUp();

      expect(
        await servers.report('sandbox_1', 'token', [
          VITE,
          { ...VITE, port: 6006, command },
        ]),
      ).toBe(true);
      expect(reports.add).toHaveBeenCalledWith(
        expect.objectContaining({
          ports: [
            expect.objectContaining({ port: 5173 }),
            expect.objectContaining({ port: 6006 }),
          ],
        }),
      );
    },
  );

  it('keeps every server when one has a very long command, and gives a new sandbox no part of it', async () => {
    const { servers, kept } = setUp();
    const script = 'x'.repeat(600);

    expect(
      await servers.keep('sandbox_1', 'token', [
        { ...VITE, command: ['node', '-e', script], label: null },
        {
          ...VITE,
          port: 6006,
          command: ['node', '-e', 'x'.repeat(200_000)],
          label: 'Docs',
        },
      ]),
    ).toBe(true);

    const [added] = present(kept.add.mock.calls[0]);
    kept.find.mockResolvedValue(added);
    expect(await servers.keptFor('sandbox_1', 'token')).toEqual([
      { ...VITE, command: ['node', '-e', script], label: null },
      { ...VITE, port: 6006, command: [], label: 'Docs' },
    ]);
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

  it('forgets what it wrote, and keeps no server, when the sandbox is removed meanwhile', async () => {
    const { servers, reports, kept } = setUp({
      removedAfter: true,
      found: stored(),
    });

    expect(await servers.report('sandbox_1', 'token', [VITE])).toBe(true);
    expect(reports.remove).toHaveBeenCalledTimes(1);
    expect(
      await servers.keep('sandbox_1', 'token', [{ ...VITE, label: null }]),
    ).toBe(true);
    expect(kept.add).not.toHaveBeenCalled();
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

  it('keeps nothing for a sandbox that retires', async () => {
    const retiring = setUp({ retiring: true });

    expect(
      await retiring.servers.keep('sandbox_1', 'token', [
        { ...VITE, label: null },
      ]),
    ).toBe(true);
    expect(retiring.kept.add).not.toHaveBeenCalled();
  });

  it('holds the sandbox in the transaction that keeps its servers, again after a version conflict', async () => {
    const { servers, sandboxes, kept, steps } = setUp({
      kept: [keptOf(VITE)],
      keptConflicts: 1,
    });
    sandboxes.findToKeepServers.mockImplementation(async () => {
      steps.push('holds the sandbox');
      return partial<Sandbox>({ keepsServers: true });
    });
    kept.find.mockImplementation(async () => {
      steps.push('reads the list');
      return keptWith(keptOf(VITE));
    });
    const save = kept.save.getMockImplementation();
    kept.save.mockImplementation(async (...written) => {
      steps.push('writes the list');
      return save?.(...written);
    });

    await servers.keep('sandbox_1', 'token', [{ ...PREVIEW, label: null }]);

    const attempt = [
      'begins',
      'holds the sandbox',
      'reads the list',
      'writes the list',
      'ends',
    ];
    expect(steps).toEqual([...attempt, ...attempt]);
    expect(kept.save).toHaveBeenCalledTimes(2);
  });

  it('leaves what a sandbox kept before when it reports once more after it closed', async () => {
    const closed = setUp({ openAfter: false, kept: [keptOf(VITE)] });

    await closed.servers.keep('sandbox_1', 'token', [
      { ...PREVIEW, label: null },
    ]);

    expect(closed.kept.save).not.toHaveBeenCalled();
    expect(closed.kept.remove).not.toHaveBeenCalled();
  });

  it('leaves what a new sandbox kept when a report of the old one is written too late', async () => {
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
        findToKeepServers: async (id) =>
          partial<Sandbox>({ keepsServers: id.value === open }),
      }),
      partial<SandboxPortsRepository>({}),
      kept,
      partial<AttachedSandboxesPort>({}),
      partial<SandboxTunnelsPort>({}),
      { inTransaction: (work) => work() },
      partial<ClockPort>({}),
      new Sha256ContentHash(),
    );
    const report = (id: string, server: typeof VITE) =>
      servers.keep(id, id, [{ ...server, label: null }]);
    await report('sandbox_1', VITE);

    open = 'sandbox_2';
    await report('sandbox_2', PREVIEW);
    await report('sandbox_1', { ...VITE, port: 6006 });

    await expect(
      servers.keptFor('sandbox_2', 'sandbox_2'),
    ).resolves.toMatchObject([{ port: PREVIEW.port }]);
  });
});
