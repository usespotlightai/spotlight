export class ReadAgentSpendingQuery {
  constructor(
    readonly agentId: string,
    readonly viewerId: string,
  ) {}
}
