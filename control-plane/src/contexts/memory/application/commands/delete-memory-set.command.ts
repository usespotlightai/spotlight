import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class DeleteMemorySetCommand {
  constructor(
    readonly setId: string,
    readonly actor: Actor,
    readonly expectedVersion: number,
  ) {}
}
