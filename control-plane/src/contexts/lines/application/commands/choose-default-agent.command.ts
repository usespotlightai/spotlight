import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class ChooseDefaultAgentCommand {
  constructor(
    readonly teamId: string,
    readonly lineId: string,
    readonly actor: Actor,
    // The key of the agent. Null for none.
    readonly agent: string | null,
  ) {}
}
