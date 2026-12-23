import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface EndedLineRun {
  readonly runId: RunId;
  readonly endedAt: Date;
  readonly cancelled: boolean;
  readonly failure: string | null;
}

// A cancelled run made nothing to send back, unless it was cancelled while it waited to retry after a time-out.
const ran = (run: EndedLineRun): boolean =>
  !run.cancelled || run.failure === 'timed-out';

// A person who sends a task back without naming a run sends back what its station made: the last run there that ended before they did. Null when none did.
export const runSentBackAt = <Run extends EndedLineRun>(
  runs: readonly Run[],
  at: Date,
): Run | null =>
  runs
    .filter((each) => ran(each) && each.endedAt.getTime() <= at.getTime())
    .reduce<Run | null>(
      (last, each) =>
        last && last.endedAt.getTime() >= each.endedAt.getTime() ? last : each,
      null,
    );
