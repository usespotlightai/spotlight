export class FixPatternInConfigCommand {
  constructor(
    readonly teamId: string,
    readonly patternId: string,
    readonly viewerId: string,
  ) {}
}
