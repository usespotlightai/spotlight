export class GenerateChangeStackAgainCommand {
  constructor(
    readonly teamId: string,
    readonly stackId: string,
    readonly viewerId: string,
  ) {}
}
