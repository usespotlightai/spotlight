import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

interface OrderedRun {
  readonly runId: RunId;
}

const placeOf = (runs: readonly OrderedRun[], run: OrderedRun): number =>
  runs.findIndex((each) => each.runId.equals(run.runId));

// Counted by place in start order and not by time, as runs can begin at the same moment.
export const countFrom = (
  runs: readonly OrderedRun[],
  first: OrderedRun,
): number => runs.length - placeOf(runs, first);

export const countThrough = (
  runs: readonly OrderedRun[],
  last: OrderedRun,
): number => placeOf(runs, last) + 1;
