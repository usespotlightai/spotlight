import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type {
  GateTask,
  SearchGate,
} from '@replays/domain/value-objects/search-gate.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface WaitingSearch {
  readonly aim: PatternAim | null;
  readonly gate: SearchGate | null;
  readonly station: { readonly stationId: StationId };
  readonly split: {
    readonly searched: readonly { readonly taskId: TaskId }[];
    readonly heldOut: readonly { readonly taskId: TaskId }[];
  };
}

interface LiveRun {
  readonly runId: RunId;
  readonly taskId: TaskId | null;
  readonly stationId: StationId | null;
  readonly unreplayableReason: string | null;
  readonly endedAt: Date;
}

/**
 * The live runs that may give a waiting search a gate task, newest first, one
 * per task and only the station's first run of it, which a replay reproduces:
 * at its station, after the evidence pack was frozen, of a task no
 * proposer saw (not the pattern's, not the set's split) and no earlier gate for
 * the pattern spent. Whether the pattern shows on it is read afterwards.
 */
export const newGateTasksOf = (input: {
  readonly search: WaitingSearch;
  readonly runs: readonly LiveRun[];
  readonly firstRuns: ReadonlySet<string>;
  readonly spent: readonly TaskId[];
}): readonly GateTask[] => {
  const { search } = input;
  const { aim, gate } = search;
  const from = gate?.from ?? null;

  if (!aim || !gate?.collects || from === null) {
    return [];
  }

  const seen = new Set(
    [
      ...aim.tasks,
      ...search.split.searched.map((each) => each.taskId),
      ...search.split.heldOut.map((each) => each.taskId),
      ...gate.tasks.map((each) => each.taskId),
      ...gate.spentTasks.map((each) => each.taskId),
      ...input.spent,
    ].map((each) => each.value),
  );
  const found: GateTask[] = [];

  for (const run of input.runs) {
    const task = run.taskId;

    if (
      task === null ||
      run.unreplayableReason !== null ||
      !input.firstRuns.has(run.runId.value) ||
      !(run.stationId?.equals(search.station.stationId) ?? false) ||
      run.endedAt.getTime() <= from.getTime() ||
      seen.has(task.value)
    ) {
      continue;
    }

    seen.add(task.value);
    found.push({ taskId: task, runId: run.runId, at: run.endedAt });
  }

  return found;
};
