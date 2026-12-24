import { reflectionNotice } from '@replays/domain/services/reflection-notice';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import {
  FailureCause,
  type FailureCauseKind,
} from '@replays/domain/value-objects/failure-cause.vo';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import type { ReflectionResult } from '@replays/domain/value-objects/reflection-result';
import { SearchIteration } from '@replays/domain/value-objects/search-iteration.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const task = (id: string) =>
  ReflectedTask.of({
    taskId: TaskId.of(id),
    originalRunId: RunId.of(`original_${id}`),
    replayRunId: RunId.of(`replayed_${id}`),
  });

const reflection = (
  causes: readonly FailureCauseKind[],
  result: ReflectionResult | null,
): SearchIteration => {
  const tasks = causes.map((_, at) => task(`task_${at}`));

  return SearchIteration.rehydrate({
    number: 3,
    state: 'ended',
    work: {
      kind: 'reflect',
      runId: RunId.of('search_run_3'),
      looked: {
        incumbent: CandidateId.of('candidate_live'),
        reflectedOn: tasks,
        causes: causes.map((cause, at) =>
          FailureCause.of({
            task: tasks[at],
            cause,
            evidence: 'It shows.',
            suggestion: null,
            at: new Date('2026-10-01T09:00:00.000Z'),
          }),
        ),
      },
      result,
    },
    agentSpent: null,
  });
};

describe('reflectionNotice', () => {
  it('tells of a reflection that ended its search, whatever it found, with why', () => {
    expect(reflectionNotice(reflection([], 'no-failures'), false)).toEqual({
      result: 'no-failures',
      endedSearch: true,
      looked: 0,
      fixes: [],
    });
    expect(
      reflectionNotice(
        reflection(['task', 'judge'], 'no-config-cause'),
        false,
      )?.fixes.map((each) => each.cause),
    ).toEqual(['task', 'judge']);
    expect(
      reflectionNotice(reflection(['config'], 'ceiling-reached'), false)
        ?.endedSearch,
    ).toBe(true);
  });

  it('tells of a search going on only for the fixes it found outside the config, and of nothing before it ended', () => {
    expect(
      reflectionNotice(reflection(['config'], 'continued'), false),
    ).toBeNull();
    expect(
      reflectionNotice(
        reflection(['config', 'check'], 'continued'),
        false,
      )?.fixes.map((each) => each.cause),
    ).toEqual(['check']);
    expect(reflectionNotice(reflection(['task'], null), false)).toBeNull();
  });

  it('does not say that a reflection ended a search that went on after it', () => {
    expect(
      reflectionNotice(reflection(['task'], 'no-config-cause'), true),
    ).toMatchObject({ endedSearch: false, looked: 1 });
    expect(reflectionNotice(reflection([], 'no-failures'), true)).toBeNull();
  });
});
