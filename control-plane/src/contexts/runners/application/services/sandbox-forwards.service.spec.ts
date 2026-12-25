import type { AttachedSandboxesPort } from '@runners/application/ports/attached-sandboxes.port';
import type { SandboxTunnelsPort } from '@runners/application/ports/sandbox-tunnels.port';
import { SandboxForwards } from '@runners/application/services/sandbox-forwards.service';
import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { InvalidListeningPortError } from '@runners/domain/exceptions/invalid-listening-port.error';
import { NoServerOnPortError } from '@runners/domain/exceptions/no-server-on-port.error';
import { SandboxDrainedError } from '@runners/domain/exceptions/sandbox-drained.error';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-04T10:00:00.000Z');

const VITE = ListeningPort.of({
  port: 5173,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'vite'],
  cwd: '/workspace',
});

const reported = () =>
  SandboxPorts.firstReport({
    sandboxId: SandboxId.of('sandbox_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    ports: [VITE],
  });

const TICKET = {
  sandboxId: 'sandbox_1',
  holder: 'fwd_1',
  port: 5173,
  person: 'user_ada',
};

const setUp = (
  input: {
    held?: boolean;
    open?: boolean;
    hostId?: string | null;
    forwarding?: string;
  } = {},
) => {
  const attached = {
    holdAttached: vi.fn(async () =>
      (input.held ?? true) ? { open: true, ready: true } : null,
    ),
    renewAttached: vi.fn(async () => ({ open: true, ready: true })),
    heldBy: vi.fn(async () => input.held ?? true),
    readyOn: vi.fn(async () =>
      input.hostId === undefined ? 'host_1' : input.hostId,
    ),
    renewEvery: () => 30_000,
  };
  const sandboxes = {
    openFor: vi.fn(async () =>
      (input.open ?? true)
        ? partial<Sandbox>({
            id: SandboxId.of('sandbox_1'),
            liveForwardOf: () =>
              input.forwarding === undefined
                ? null
                : LeaseHolder.forward(input.forwarding, {
                    person: 'user_ada',
                    port: 5173,
                  }),
          })
        : null,
    ),
  };
  const reports = partial<SandboxPortsRepository>({
    find: vi.fn(async () => reported()),
  });
  const tunnels = {
    open: vi.fn(),
    openPort: vi.fn(async () => null),
  };
  const forwards = new SandboxForwards(
    partial<AttachedSandboxesPort>(attached),
    partial<SandboxRepository>(sandboxes),
    reports,
    partial<SandboxTunnelsPort>(tunnels),
    { generate: () => 'fwd_1' },
    { now: () => NOW, sleep: async () => {} },
  );

  return { forwards, attached, sandboxes, tunnels };
};

describe('SandboxForwards', () => {
  it('holds the open sandbox of the key with a forward lease for the person, on a port it listens on', async () => {
    const { forwards, attached } = setUp();

    expect(
      await forwards.hold('ws_1', 'work/task-task_1', 5173, 'user_ada'),
    ).toEqual({ sandboxId: 'sandbox_1', holder: 'fwd_1', port: 5173 });
    expect(attached.holdAttached).toHaveBeenCalledWith(
      'sandbox_1',
      { kind: 'forward', holder: 'fwd_1', person: 'user_ada', port: 5173 },
      NOW,
    );
  });

  it('keeps the live forward the person already holds of the port', async () => {
    const { forwards, attached } = setUp({ forwarding: 'fwd_0' });

    expect(
      await forwards.hold('ws_1', 'work/task-task_1', 5173, 'user_ada'),
    ).toEqual({ sandboxId: 'sandbox_1', holder: 'fwd_0', port: 5173 });
    expect(attached.holdAttached).toHaveBeenCalledWith(
      'sandbox_1',
      { kind: 'forward', holder: 'fwd_0', person: 'user_ada', port: 5173 },
      NOW,
    );
  });

  it('forwards no port that is out of range or that no server listens on, and none of a sandbox that is not open', async () => {
    await expect(
      setUp().forwards.hold('ws_1', 'work/task-task_1', 70_000, 'user_ada'),
    ).rejects.toThrow(InvalidListeningPortError);
    await expect(
      setUp().forwards.hold('ws_1', 'work/task-task_1', 6006, 'user_ada'),
    ).rejects.toThrow(NoServerOnPortError);
    await expect(
      setUp({ open: false }).forwards.hold(
        'ws_1',
        'work/task-task_1',
        5173,
        'user_ada',
      ),
    ).rejects.toThrow(NoServerOnPortError);
  });

  it('says the sandbox drained when it refuses the lease', async () => {
    await expect(
      setUp({ held: false }).forwards.hold(
        'ws_1',
        'work/task-task_1',
        5173,
        'user_ada',
      ),
    ).rejects.toThrow(SandboxDrainedError);
  });

  it('admits a socket only for a lease the person holds, a port in range, and a port that still listens', async () => {
    const { forwards, attached } = setUp();

    expect(await forwards.admits(TICKET)).toBe(true);
    expect(attached.heldBy).toHaveBeenCalledWith(
      'sandbox_1',
      { kind: 'forward', holder: 'fwd_1', person: 'user_ada', port: 5173 },
      NOW,
    );
    expect(await forwards.admits({ ...TICKET, port: 6006 })).toBe(false);
    expect(await forwards.admits({ ...TICKET, port: 0 })).toBe(false);
    expect(await forwards.admits({ ...TICKET, port: 70_000 })).toBe(false);
    expect(await setUp({ held: false }).forwards.admits(TICKET)).toBe(false);
  });

  it('renews only the lease it holds', async () => {
    const { forwards, attached } = setUp();

    await forwards.renew(TICKET);

    expect(attached.renewAttached).toHaveBeenCalledWith(
      'sandbox_1',
      { kind: 'forward', holder: 'fwd_1', person: 'user_ada', port: 5173 },
      NOW,
    );
    expect(attached.holdAttached).not.toHaveBeenCalled();
  });

  it('takes the lease anew for the same person and port', async () => {
    const { forwards, attached } = setUp();

    expect(await forwards.reattach(TICKET)).toEqual({
      open: true,
      ready: true,
    });
    expect(attached.holdAttached).toHaveBeenCalledExactlyOnceWith(
      'sandbox_1',
      { kind: 'forward', holder: 'fwd_1', person: 'user_ada', port: 5173 },
      NOW,
    );
    expect(await setUp({ held: false }).forwards.reattach(TICKET)).toBeNull();
  });

  it('opens a stream of the port on the host the sandbox is ready on', async () => {
    const { forwards, tunnels } = setUp();

    await forwards.stream(TICKET);
    expect(tunnels.openPort).toHaveBeenCalledWith('host_1', 'sandbox_1', 5173);

    const unplaced = setUp({ hostId: null });
    expect(await unplaced.forwards.stream(TICKET)).toBeNull();
    expect(unplaced.tunnels.openPort).not.toHaveBeenCalled();
  });
});
