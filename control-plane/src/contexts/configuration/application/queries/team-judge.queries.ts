import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

export class ReadTeamJudgeQuery {
  constructor(
    readonly judgeId: string,
    readonly principal: Principal,
  ) {}
}

export class ImportTeamJudgeQuery {
  constructor(
    readonly workspaceId: string,
    readonly address: string,
    readonly principal: Principal,
  ) {}
}

export class ListTeamJudgesQuery {
  constructor(
    readonly workspaceId: string,
    readonly principal: Principal,
  ) {}
}
