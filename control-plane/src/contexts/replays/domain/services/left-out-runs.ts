import type { Replayable } from '@replays/domain/aggregates/replay-set.aggregate';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';

const UNSAID = 'Spotlight cannot replay it.';

export type RecentRun = Pick<Replayable, 'unreplayableReason' | 'reason'>;

export interface LeftOutRuns {
  readonly unreplayableReason: UnreplayableReason;
  readonly reason: string;
  readonly runs: number;
}

export const leftOutOf = (
  recent: readonly RecentRun[],
): readonly LeftOutRuns[] => {
  const byReason = new Map<UnreplayableReason, LeftOutRuns>();

  for (const run of recent) {
    if (run.unreplayableReason === null) {
      continue;
    }

    const seen = byReason.get(run.unreplayableReason);

    byReason.set(run.unreplayableReason, {
      unreplayableReason: run.unreplayableReason,
      reason: seen?.reason ?? run.reason ?? UNSAID,
      runs: (seen?.runs ?? 0) + 1,
    });
  }

  return [...byReason.values()].sort((one, other) => other.runs - one.runs);
};
