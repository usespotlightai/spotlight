import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';

export interface RecentRun {
  readonly unreplayableReason: UnreplayableReason | null;
  readonly reason: string | null;
}

/** Recent runs of a station that a replay set cannot take, for one reason. */
export interface LeftOutRuns {
  readonly reason: UnreplayableReason;
  readonly description: string;
  readonly runs: number;
}

// The reasons the station's recent runs were left out of its replay set, the commonest first.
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
      reason: run.unreplayableReason,
      description: seen?.description ?? run.reason ?? run.unreplayableReason,
      runs: (seen?.runs ?? 0) + 1,
    });
  }

  return [...byReason.values()].sort((one, other) => other.runs - one.runs);
};
