export class DismissPatternCommand {
  constructor(
    readonly teamId: string,
    readonly patternId: string,
    readonly viewerId: string,
  ) {}
}
