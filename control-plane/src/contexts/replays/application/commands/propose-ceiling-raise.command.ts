import type { RaisedCeiling } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class ProposeCeilingRaiseCommand {
  constructor(
    readonly teamId: string,
    readonly stationId: string,
    readonly ceiling: RaisedCeiling,
    // What a refused start the server did not keep needs, as its refusal named it; null for the one it keeps.
    readonly to: number | null,
    readonly actor: Actor,
  ) {}
}
