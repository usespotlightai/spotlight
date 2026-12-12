export interface MemoryRemembering {
  readonly body: string;
  readonly scope: string | null;
  readonly paths: readonly string[];
}

export class RememberCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly remembering: MemoryRemembering,
  ) {}
}
