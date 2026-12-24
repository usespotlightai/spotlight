export class DeleteTaskCommand {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly viewerId: string,
    readonly onlyWithoutAgent: boolean = false,
  ) {}
}
