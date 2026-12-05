import type { SandboxForwardDto } from '@runners/application/dto/sandbox-forward.dto';

export const SANDBOX_FORWARDS = Symbol('SANDBOX_FORWARDS');

export interface SandboxForwardsPort {
  hold(
    workspaceId: string,
    key: string,
    port: number,
    person: string,
  ): Promise<SandboxForwardDto>;
}
