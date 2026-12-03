// A team member asks for the line of their team; the admin API, which authorises the operator of the deployment, asks with no asker.
export class SweepLineUsageCommand {
  constructor(
    readonly lineId: string,
    readonly asker: {
      readonly teamId: string;
      readonly viewerId: string;
    } | null,
  ) {}
}
