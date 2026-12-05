import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { SandboxPortsVersionConflictError } from '@runners/domain/exceptions/sandbox-ports-version-conflict.error';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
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
};

const stored = () =>
  SandboxPorts.rehydrate({
    sandboxId: SandboxId.of('sandbox_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    ports: [ListeningPort.of(VITE)],
    version: 3,
  });

const setUp = (
  input: {
    open?: boolean;
    openAfter?: boolean;
    found?: SandboxPorts | null;
    conflicts?: number;
  } = {},
) => {
  let conflicts = input.conflicts ?? 0;
  const authenticated = partial<SandboxesPort>({
    authenticate: vi.fn(async () => ({
      id: 'sandbox_1',
      workspaceId: 'ws_1',
      key: 'work/task-task_1',
      open: input.open ?? true,
    })),
  });
  const sandboxes = {
    find: vi.fn(async () =>
      partial<Sandbox>({ isOpen: input.openAfter ?? true }),
    ),
    openFor: vi.fn(async () =>
      partial<Sandbox>({ id: SandboxId.of('sandbox_1') }),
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
  const servers = new SandboxServers(
    authenticated,
    partial<SandboxRepository>(sandboxes),
    partial<SandboxPortsRepository>(reports),
  );

  return { servers, sandboxes, reports };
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

  it('lists the ports of the open sandbox of a key', async () => {
    const { servers, sandboxes } = setUp({ found: stored() });

    await expect(
      servers.listeningIn('ws_1', 'work/task-task_1'),
    ).resolves.toEqual([VITE]);
    expect(sandboxes.openFor).toHaveBeenCalledTimes(1);
  });
});
