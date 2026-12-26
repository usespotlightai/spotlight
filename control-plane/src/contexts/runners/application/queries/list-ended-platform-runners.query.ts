// For the admin API. The caller authorises the operator of the deployment.
export class ListEndedPlatformRunnersQuery {
  constructor(
    readonly since: Date,
    readonly until: Date,
    readonly after: string | null,
    readonly limit: number,
  ) {}
}
