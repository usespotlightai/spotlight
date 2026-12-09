import type { RaisedCeiling } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class ProposeCeilingRaiseCommand {
  constructor(
    readonly teamId: string,
    readonly stationId: string,
    readonly ceiling: RaisedCeiling,
    readonly actor: Actor,
  ) {}
}
