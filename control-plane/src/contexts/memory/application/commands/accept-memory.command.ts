export class AcceptMemoryCommand {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly runId: string,
    readonly proposalId: string,
    readonly viewerId: string,
  ) {}
}
