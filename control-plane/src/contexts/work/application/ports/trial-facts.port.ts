import type { TaskNoteKind } from '@work/domain/entities/task-note.entity';

export const TRIAL_FACTS = Symbol('TRIAL_FACTS');

export interface TaskRunFacts {
  readonly runId: string;
  readonly taskId: string;
  readonly stationId: string;
  readonly briefed: boolean;
  readonly reviewing: string | null;
  readonly taskExists: boolean;
  // The kinds of the notes the run wrote on its task, in order.
  readonly noteKinds: readonly TaskNoteKind[];
  readonly title: string | null;
}

export interface TrialFactsPort {
  ofTaskRuns(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, TaskRunFacts>>;
}
