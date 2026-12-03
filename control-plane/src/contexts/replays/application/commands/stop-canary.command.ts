import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class StopCanaryCommand {
  constructor(
    readonly teamId: string,
    readonly canaryId: string,
    readonly actor: Actor,
  ) {}
}
