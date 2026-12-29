export class ListGoalsQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
  ) {}
}

export class ReadGoalQuery {
  constructor(
    readonly teamId: string,
    readonly goalId: string,
    readonly viewerId: string,
  ) {}
}
