export class UnlinkPatternCommand {
  constructor(
    readonly teamId: string,
    readonly patternId: string,
    readonly viewerId: string,
  ) {}
}
