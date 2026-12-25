import type { SandboxVisitorsPort } from '@runners/application/ports/sandbox-visitors.port';
import type { WorkingCopyAccessPort } from '@runners/application/ports/working-copy-access.port';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class SandboxVisitors implements SandboxVisitorsPort {
  constructor(
    private readonly sandboxes: SandboxRepository,
    private readonly workingCopies: WorkingCopyAccessPort,
  ) {}

  async mayOpen(person: string, sandboxId: string): Promise<boolean> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    return found?.key
      ? this.workingCopies.mayOpen(
          UserId.of(person),
          found.workspaceId,
          found.key.value,
        )
      : false;
  }
}
