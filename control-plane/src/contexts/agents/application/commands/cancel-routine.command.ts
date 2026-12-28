export class CancelRoutineCommand {
  constructor(
    readonly agentId: string,
    readonly userId: string,
    readonly routineId: string,
  ) {}
}
