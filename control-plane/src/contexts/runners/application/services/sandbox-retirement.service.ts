import type { SandboxRetirementPort } from '@runners/application/ports/sandbox-retirement.port';
import type { SandboxServers } from '@runners/application/services/sandbox-servers.service';

export class SandboxRetirement implements SandboxRetirementPort {
  constructor(
    private readonly sandboxes: SandboxRetirementPort,
    private readonly servers: SandboxServers,
  ) {}

  async retire(workspaceId: string, key: string): Promise<void> {
    await this.sandboxes.retire(workspaceId, key);
    await this.servers.forgetKept(workspaceId, key);
  }

  keepOpen(workspaceId: string, key: string): Promise<void> {
    return this.sandboxes.keepOpen(workspaceId, key);
  }

  async replace(workspaceId: string, key: string): Promise<void> {
    await this.sandboxes.replace(workspaceId, key);
    await this.servers.forgetKept(workspaceId, key);
  }
}
