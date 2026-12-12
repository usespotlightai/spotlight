export class ForgetCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly key: string,
    readonly because: string,
  ) {}
}
