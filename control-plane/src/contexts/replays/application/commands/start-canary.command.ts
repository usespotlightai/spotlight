import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class StartCanaryCommand {
  constructor(
    readonly teamId: string,
    readonly pullRequestId: string,
    readonly actor: Actor,
  ) {}
}
