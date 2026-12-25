import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';

export const SANDBOX_UPKEEP = Symbol('SANDBOX_UPKEEP');

export interface SandboxUpkeepPort {
  canAddHost(host: RunnerHost): Promise<boolean>;

  // Tells the sandboxes on a host that Spotlight did not know that it is back.
  foundOn(host: RunnerHost): Promise<void>;

  toDrainOn(host: RunnerHost): Promise<readonly string[]>;

  drainWarmOn(hostId: HostId): Promise<void>;

  loseAllOn(hostId: HostId, at: Date): Promise<void>;

  droppedBy(hostId: HostId, sandboxId: SandboxId, at: Date): Promise<void>;

  drainIdle(now: Date): Promise<void>;
}
