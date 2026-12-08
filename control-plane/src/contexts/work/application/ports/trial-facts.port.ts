import type { TaskNoteKind } from '@work/domain/entities/task-note.entity';
import type { TrialNote } from '@work/domain/services/trialability';

export const TRIAL_FACTS = Symbol('TRIAL_FACTS');

export interface TaskRunFacts {
  readonly runId: string;
  readonly taskId: string;
  readonly stationId: string;
  readonly briefed: boolean;
  readonly reviewing: string | null;
  readonly taskExists: boolean;
  readonly noteKinds: readonly TaskNoteKind[];
  // The run's notes and the notes people wrote on its task.
  readonly notes: readonly TrialNote[];
  readonly title: string | null;
}

export interface TrialFactsPort {
  ofTaskRuns(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, TaskRunFacts>>;
}
