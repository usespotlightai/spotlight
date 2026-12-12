export class RejectMemoryCommand {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly runId: string,
    readonly proposalId: string,
    readonly viewerId: string,
  ) {}
}
