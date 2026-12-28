export class ResumeRoutineCommand {
  constructor(
    readonly agentId: string,
    readonly userId: string,
    readonly routineId: string,
  ) {}
}
