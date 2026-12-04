import type { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';

export interface SandboxPortsRepository {
  find(sandboxId: SandboxId): Promise<SandboxPorts | null>;

  add(ports: SandboxPorts): Promise<void>;

  save(ports: SandboxPorts): Promise<void>;

  remove(ports: SandboxPorts): Promise<void>;
}
