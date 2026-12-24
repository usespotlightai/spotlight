import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface EndedLineRun {
  readonly runId: RunId;
  readonly endedAt: Date;
  // A run that only a cancellation ended is none a person sends back.
  readonly onlyCancelled: boolean;
}

// A person who sends a task back without naming a run sends back what its station made: the last run there that ended before they did. Null when none did.
export const runSentBackAt = <Run extends EndedLineRun>(
  runs: readonly Run[],
  at: Date,
): Run | null =>
  runs
    .filter(
      (each) => !each.onlyCancelled && each.endedAt.getTime() <= at.getTime(),
    )
    .reduce<Run | null>(
      (last, each) =>
        last && last.endedAt.getTime() >= each.endedAt.getTime() ? last : each,
      null,
    );
