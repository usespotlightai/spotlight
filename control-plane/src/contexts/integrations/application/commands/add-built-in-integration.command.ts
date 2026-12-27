import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class AddBuiltInIntegrationCommand {
  constructor(
    readonly teamId: string,
    readonly integration: string,
    readonly actor: Actor,
  ) {}
}
