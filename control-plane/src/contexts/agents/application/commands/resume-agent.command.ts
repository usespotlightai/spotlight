import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class ResumeAgentCommand {
  constructor(
    readonly agentId: string,
    readonly actor: Actor,
  ) {}
}
