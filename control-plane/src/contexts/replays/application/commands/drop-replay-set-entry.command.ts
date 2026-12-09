import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class DropReplaySetEntryCommand {
  constructor(
    readonly teamId: string,
    readonly stationId: string,
    readonly runId: string,
    readonly actor: Actor,
  ) {}
}
