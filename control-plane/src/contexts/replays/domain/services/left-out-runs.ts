import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';

const UNSAID = 'Spotlight cannot replay it.';

export interface RecentRun {
  readonly unreplayableReason: UnreplayableReason | null;
  readonly reason: string | null;
}

export interface LeftOutRuns {
  readonly reason: UnreplayableReason;
  readonly description: string;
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
      reason: run.unreplayableReason,
      description: seen?.description ?? run.reason ?? UNSAID,
      runs: (seen?.runs ?? 0) + 1,
    });
  }

  return [...byReason.values()].sort((one, other) => other.runs - one.runs);
};
