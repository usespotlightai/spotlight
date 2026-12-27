import type { RoutineSchedule } from '@agents/application/ports/routines.port';

export class PlanRoutineCommand {
  constructor(
    readonly agentId: string,
    readonly userId: string,
    readonly title: string,
    readonly instruction: string,
    readonly schedule: RoutineSchedule,
    readonly timezone: string | null,
  ) {}
}
