export class ListTaskPullRequestsQuery {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly viewerId: string,
  ) {}
}

export class ListBoardPullRequestsQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
  ) {}
}
