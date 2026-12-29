import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

export class ReadAgentResourceQuery {
  constructor(
    readonly agentId: string,
    readonly principal: Principal,
  ) {}
}
