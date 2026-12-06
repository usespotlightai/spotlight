import {
  agentStarted,
  unstartedTasksOf,
} from '@replays/domain/services/started-runs';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

type Entry = ReplayOutcome['entries'][number];

const entry = (
  task: string,
  steps: number | null | undefined,
  more: Partial<Entry> = {},
): Entry =>
  partial<Entry>({
    taskId: TaskId.of(task),
    run: RunId.of(`run_${task}`),
    hasEnded: true,
    measures:
      steps === undefined
        ? null
        : partial<NonNullable<Entry['measures']>>({ steps }),
    ...more,
  });

describe('replay runs whose agent never started (R9)', () => {
  it('counts a run as started only once it took a step', () => {
    expect(agentStarted(entry('a', 4))).toBe(true);
    expect(agentStarted(entry('a', 0))).toBe(false);
    expect(agentStarted(entry('a', null))).toBe(false);
    expect(agentStarted(entry('a', undefined))).toBe(false);
  });

  it('names the task of each ended run that never started, not of runs still going or never dispatched', () => {
    expect(
      unstartedTasksOf(
        partial<ReplayOutcome>({
          entries: [
            entry('a', 0),
            entry('a', 0),
            entry('b', 3),
            entry('c', 0, { hasEnded: false }),
            entry('d', 0, { run: null }),
          ],
        }),
      ).map((each) => each.value),
    ).toEqual(['a', 'a']);
    expect(unstartedTasksOf(null)).toEqual([]);
  });
});
