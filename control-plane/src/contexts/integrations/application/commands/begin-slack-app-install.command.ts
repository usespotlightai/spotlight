export class BeginSlackAppInstallCommand {
  constructor(
    readonly slug: string,
    readonly agentId: string,
    readonly viewerId: string,
  ) {}
}
