// For the admin API. The caller authorises the operator of the deployment.
export class RebuildRunDigestsCommand {
  constructor(
    readonly after: string | null,
    readonly limit: number,
  ) {}
}
