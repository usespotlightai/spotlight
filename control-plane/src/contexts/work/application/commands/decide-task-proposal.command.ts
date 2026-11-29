export class AcceptTaskProposalCommand {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly number: number,
    readonly userId: string,
  ) {}
}

export class DismissTaskProposalCommand {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly number: number,
    readonly userId: string,
  ) {}
}

export class RestoreTaskProposalCommand {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly number: number,
    readonly userId: string,
  ) {}
}
