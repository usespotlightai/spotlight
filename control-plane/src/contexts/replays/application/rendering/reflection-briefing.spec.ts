import { ReflectionBriefing } from '@replays/application/rendering/reflection-briefing';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const briefing = (seed: boolean, keep: readonly SearchableField[] = []) =>
  ReflectionBriefing.of({
    stationKey: 'build',
    stationName: 'Build',
    lineKey: 'delivery',
    iteration: 3,
    iterations: 5,
    incumbentName: seed ? 'seed' : 'in-order',
    seed,
    keep,
    tasks: [
      ReflectedTask.of({
        taskId: TaskId.of('task_1'),
        originalRunId: RunId.of('original_1'),
        replayRunId: RunId.of('replayed_1'),
      }),
    ],
  });

describe('ReflectionBriefing', () => {
  it('requests one cause per failing task, and no candidate', () => {
    const briefed = briefing(false);

    expect(briefed).toContain('| `task_1` | `original_1` | `replayed_1` |');
    expect(briefed).toContain(
      'spotlight cause --task <task> --cause config|task|judge|check|infra --evidence <text | @file> [--suggestion <text | @file>]',
    );
    expect(briefed).toContain(
      'Spotlight rejects `spotlight candidate` from it',
    );
    expect(briefed).toContain(
      'spotlight history --station build --line delivery',
    );
    expect(briefed).toContain('`candidates/in-order/runs/<original run>/`');
    expect(briefed).toContain(
      'The best config so far is the candidate `in-order`',
    );
  });

  it('names the live config when nothing beat it', () => {
    expect(briefing(true)).toContain(
      'The best config so far is the live config the search started from, `seed`',
    );
  });

  it('blames the config only for what the search may change', () => {
    expect(briefing(true)).toContain(
      'a change the search may make (its prompt, model, effort, tools, skills and the like)',
    );
    expect(briefing(true, ['harness', 'model'])).toContain(
      'a change the search may make (only to its prompt, effort, profile, skills, tools, decisions, memories, description; it keeps its harness, model)',
    );
  });
});
