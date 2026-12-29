export class AddTaskCommand {
  constructor(
    readonly teamId: string,
    readonly lineId: string,
    readonly stationId: string,
    readonly title: string,
    readonly description: string | null,
    readonly createdBy: string,
    readonly attachments: readonly string[] = [],
    readonly base: string | null = null,
    readonly blockedBy: readonly string[] = [],
    readonly taskId: string | null = null,
    readonly onlyWithoutAgent: boolean = false,
  ) {}
}
