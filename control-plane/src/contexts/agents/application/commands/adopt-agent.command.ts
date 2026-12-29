import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class AdoptAgentCommand {
  constructor(
    readonly agentId: string,
    readonly actor: Actor,
    readonly expectedVersion: number,
    readonly definition: unknown,
  ) {}
}
