import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class SendHeldJudgeProposalCommand {
  constructor(
    readonly teamId: string,
    readonly stationId: string,
    readonly actor: Actor,
  ) {}
}
