export class SearchTeamPatternsQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
    readonly search: string,
  ) {}
}
