export class ReviseNotebookCommand {
  constructor(
    readonly agentId: string,
    readonly userId: string,
    // The revision that the person read, or 0 for none.
    readonly base: number,
    readonly body: string,
  ) {}
}
