import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class SetModelKeyCommand {
  constructor(
    readonly slug: string,
    readonly actor: Actor,
    readonly key: string,
  ) {}
}
