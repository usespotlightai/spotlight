import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class RemoveAgentCommand {
  constructor(
    readonly agentId: string,
    readonly actor: Actor,
    readonly expectedVersion: number,
  ) {}
}
