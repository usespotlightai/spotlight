// For the admin API. The caller authorises the operator of the deployment.
export class RedeliverFailedDeliveriesCommand {
  constructor(
    readonly since: Date,
    readonly limit: number,
  ) {}
}
