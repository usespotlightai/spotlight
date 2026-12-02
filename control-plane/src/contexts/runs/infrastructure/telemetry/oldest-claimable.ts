import { claimableAt } from '@runs/domain/value-objects/run-waiting';

type WaitingFacts = Parameters<typeof claimableAt>[0];

interface QueuedRun extends WaitingFacts {
  readonly workspaceId: string;
  readonly queuedAt: Date;
}

export const oldestClaimableByWorkspace = (
  runs: readonly QueuedRun[],
  now: Date,
): ReadonlyMap<string, Date> => {
  const oldest = new Map<string, Date>();

  for (const each of runs.filter((one) => claimableAt(one, now))) {
    const first = oldest.get(each.workspaceId);

    if (!first || each.queuedAt < first) {
      oldest.set(each.workspaceId, each.queuedAt);
    }
  }

  return oldest;
};
