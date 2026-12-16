import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class CreateTeamJudgeCommand {
  constructor(
    readonly teamId: string,
    readonly actor: Actor,
    readonly idempotencyKey: string,
    readonly definition: unknown,
  ) {}
}

export class UpdateTeamJudgeCommand {
  constructor(
    readonly judgeId: string,
    readonly actor: Actor,
    readonly expectedVersion: number,
    readonly definition: unknown,
  ) {}
}

export class DeleteTeamJudgeCommand {
  constructor(
    readonly judgeId: string,
    readonly actor: Actor,
    readonly expectedVersion: number,
  ) {}
}
