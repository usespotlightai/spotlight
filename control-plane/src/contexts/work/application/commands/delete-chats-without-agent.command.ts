// For the admin API. The caller authorises the operator of the deployment.
export class DeleteChatsWithoutAgentCommand {
  constructor(
    readonly after: string | null,
    readonly limit: number,
    readonly deletes: boolean,
  ) {}
}
