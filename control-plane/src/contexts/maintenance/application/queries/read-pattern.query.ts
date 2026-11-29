export class ReadPatternQuery {
  constructor(
    readonly teamId: string,
    readonly patternId: string,
    readonly viewerId: string,
  ) {}
}
