export class RecordDeliveryCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly keys: readonly string[],
  ) {}
}
