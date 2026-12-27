export class RestoreNotebookCommand {
  constructor(
    readonly agentId: string,
    readonly userId: string,
    readonly revision: number,
    // The newest revision that the person saw.
    readonly base: number,
  ) {}
}
