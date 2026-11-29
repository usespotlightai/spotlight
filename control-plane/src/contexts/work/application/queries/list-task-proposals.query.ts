export class ListTaskProposalsQuery {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly runId: string | null,
    readonly viewerId: string,
  ) {}
}
