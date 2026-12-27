export class GenerateRunChangeStackCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly attempt: number,
    readonly diff: string | null,
    readonly repository: string | null,
    readonly base: string | null,
    readonly redacted: readonly string[],
  ) {}
}
