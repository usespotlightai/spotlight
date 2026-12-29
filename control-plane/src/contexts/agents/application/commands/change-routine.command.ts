import type { RoutineSchedule } from '@agents/application/ports/routines.port';

/** What is left out stays as it is. */
export interface WrittenRoutineChanges {
  readonly title?: string | undefined;
  readonly instruction?: string | undefined;
  readonly schedule?: RoutineSchedule | undefined;
  readonly timezone?: string | undefined;
}

export class ChangeRoutineCommand {
  constructor(
    readonly agentId: string,
    readonly userId: string,
    readonly routineId: string,
    readonly changes: WrittenRoutineChanges,
  ) {}
}
