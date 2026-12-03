import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class StopReplayCheckCommand {
  constructor(
    readonly teamId: string,
    readonly checkId: string,
    readonly actor: Actor,
  ) {}
}
