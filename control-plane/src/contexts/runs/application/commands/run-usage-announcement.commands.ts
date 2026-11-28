// For the admin API. The caller authorises the operator of the deployment.
export class AnnounceRunUsageCommand {
  constructor(
    readonly since: Date,
    readonly after: string | null,
    readonly limit: number,
  ) {}
}
