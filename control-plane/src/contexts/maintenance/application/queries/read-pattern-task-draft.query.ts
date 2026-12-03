export class ReadPatternTaskDraftQuery {
  constructor(
    readonly teamId: string,
    readonly patternId: string,
    readonly viewerId: string,
  ) {}
}
