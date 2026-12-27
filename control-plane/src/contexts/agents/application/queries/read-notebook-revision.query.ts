export class ReadNotebookRevisionQuery {
  constructor(
    readonly agentId: string,
    readonly revision: number,
    readonly viewerId: string,
  ) {}
}
