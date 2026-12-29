import { SearchBriefing } from '@replays/application/rendering/search-briefing';
import { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const briefed = (
  objective: SearchObjective,
  configCauses: readonly FailureCause[] = [],
  asks: readonly string[] = [],
  pattern: Parameters<typeof SearchBriefing.of>[0]['pattern'] = null,
  lessons: Parameters<typeof SearchBriefing.of>[0]['lessons'] = [],
  keep: readonly SearchableField[] = [],
) =>
  SearchBriefing.of({
    stationKey: 'build',
    stationName: 'Build',
    lineKey: 'delivery',
    seed: StationBlock.of({ key: 'build', name: 'Build', kind: 'work' }),
    iteration: 1,
    iterations: 3,
    perIteration: 2,
    left: Money.of(40, 'USD'),
    ceiling: Money.ceiling(50, 'USD'),
    searchedTasks: 7,
    heldOutTasks: 3,
    objective,
    keep,
    unwritable: null,
    configCauses,
    asks,
    pattern,
    lessons,
  });

describe('SearchBriefing', () => {
  it('gives a pattern search the pattern’s signal, what the live config’s replays showed and its runs, and compares on it', () => {
    const brief = briefed('pattern', [], [], {
      shows: 'The run calls bash, and the call fails with: No such tool',
      reproduction:
        'The live config’s replays showed the pattern in 4 of 6 replays of 3 of its tasks, and in 1 of 14 replays of the other tasks.',
      runs: ['run_1', 'run_2'],
      provesOnCanary: false,
    });

    expect(brief).toContain('compares candidates on it');
    expect(brief).toContain(
      'A run shows the pattern when: The run calls bash, and the call fails with: No such tool.',
    );
    expect(brief).toContain('in 4 of 6 replays of 3 of its tasks');
    expect(brief).toContain('Live runs that showed it: `run_1`, `run_2`.');
    expect(briefed('success')).not.toContain('The pattern, and how');
  });

  it('tells the agent of a cost pattern to propose one candidate per cheaper model, cheapest first (R11-P2-75)', () => {
    const pattern = {
      shows: 'Runs cost more than they used to',
      reproduction: null,
      runs: [],
      provesOnCanary: false,
    };
    const brief = briefed('pattern', [], [], {
      ...pattern,
      ladder: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    });

    expect(brief).toContain('## The models to try');
    expect(brief).toContain(
      'one candidate each: `claude-haiku-5-5`, `claude-sonnet-5-5`. Propose them in that order, cheapest first.',
    );
    expect(briefed('pattern', [], [], pattern)).not.toContain(
      'The models to try',
    );
  });

  it('tells the agent of a pattern no replay can show that it proposes one change for a canary', () => {
    const brief = briefed('pattern', [], [], {
      shows: 'The station never loads the skill release-notes',
      reproduction: null,
      runs: [],
      provesOnCanary: true,
    });

    expect(brief).toContain('a canary on the station');
    expect(brief).toContain('Propose the one change that removes the pattern');
    expect(brief).not.toContain('compares candidates on it');
  });

  it('does not tell the agent its change replays only on the other tasks when a quiet station’s seed replayed the pattern’s tasks first (DOP-59)', () => {
    const brief = briefed('pattern', [], [], {
      shows: 'The run calls bash, and the call fails with: No such tool',
      reproduction:
        'The live config’s replays showed the pattern in 1 of 4 replays of 2 of its tasks, and in 0 of 14 replays of the other tasks.',
      runs: [],
      provesOnCanary: true,
    });

    expect(brief).toContain('no replay here can prove a fix for');
    expect(brief).not.toContain('replays it only on the station');
  });

  it('tells the agent a better candidate succeeds on more tasks when the search looks for success', () => {
    expect(briefed('success')).toContain(
      'A candidate is better when it succeeds on more tasks.',
    );
    expect(briefed('success')).not.toContain('less cost');
  });

  it('rules out changes that hide a failure, with the rules maintenance briefs give, and says what is left to a person', () => {
    const briefing = briefed('success');

    expect(briefing).toContain('## Fix the cause, do not hide it');
    expect(briefing).toContain(
      'unless you show that the limit itself is the cause and say why in the hypothesis;',
    );
    expect(briefing).toContain('- catch an error and ignore it.');
    expect(briefing).toContain(
      'is left to a person and never picked by itself',
    );
  });

  it('tells the agent to find the same success for less when the search looks for cost', () => {
    const briefing = briefed('cost');

    expect(briefing).toContain(
      'this search looks for the same success at less cost',
    );
    expect(briefing).toContain(
      'One that succeeds clearly less often is out, however cheap.',
    );
  });

  it('passes on what looking into a stall found the config could fix, and says nothing of it before', () => {
    const found = FailureCause.of({
      task: ReflectedTask.of({
        taskId: TaskId.of('task_7'),
        originalRunId: RunId.of('original_7'),
        replayRunId: RunId.of('replayed_7'),
      }),
      cause: 'config',
      evidence: 'It never ran the migration the prompt did not mention.',
      suggestion: 'Tell it to run migrations first.',
      at: new Date('2026-10-01T09:00:00.000Z'),
    });

    expect(briefed('success')).not.toContain('looking into the stall');
    expect(briefed('success', [found])).toContain(
      '- Task `task_7`: It never ran the migration the prompt did not mention. Suggested: Tell it to run migrations first.',
    );
  });
  it('gives the agent each problem it was asked to fix, and says nothing of it when none was', () => {
    const briefing = briefed(
      'success',
      [],
      [
        'The agents keep skipping the CHANGELOG.',
        'The agents keep writing vague PR titles.',
      ],
    );

    expect(briefed('success')).not.toContain('asked to fix');
    expect(briefing).toContain('## What you were asked to fix');
    expect(briefing).toContain(
      '### Problem 1\n\nThe agents keep skipping the CHANGELOG.',
    );
    expect(briefing).toContain(
      '### Problem 2\n\nThe agents keep writing vague PR titles.',
    );
    expect(briefing).toContain(
      'Spotlight rejects a candidate that runs as the live config or the block below does',
    );
  });

  it('gives the lessons of earlier changes to the station after what it was asked to fix, and nothing without them', () => {
    const briefing = briefed('pattern', [], ['Stop calling bash.'], null, [
      {
        cue: 'When runs show: The run calls bash, and the call fails',
        lesson:
          'Made it worse: a change to the tools (Removing bash leaves no shell.)',
        verdict: 'hurt',
        confidence: 'high',
        notes: ['Its canary on live tasks did worse than the live config.'],
      },
    ]);

    expect(briefing).toContain(
      '## What earlier changes taught\n\nSpotlight keeps a lesson from what each earlier change to this station did, judged only on what proposers may see. Use them to avoid a change that did not work, and to build on one that did:\n\n- When runs show: The run calls bash, and the call fails. Made it worse: a change to the tools (Removing bash leaves no shell.): hurt, high confidence. Its canary on live tasks did worse than the live config.',
    );
    expect(briefing.indexOf('## What you were asked to fix')).toBeLessThan(
      briefing.indexOf('## What earlier changes taught'),
    );
    expect(briefed('pattern')).not.toContain('What earlier changes taught');
  });

  describe('of a search that keeps fields', () => {
    const keeping = (
      objective: SearchObjective,
      ...keep: readonly SearchableField[]
    ) => briefed(objective, [], [], null, [], keep);

    it('lists only the fields that may change, and says which the search keeps', () => {
      const briefing = keeping('success', 'harness', 'model');

      expect(briefing).toContain(
        "A candidate may change only the station's `prompt`, `effort`, `profile`, `skills`, `tools`, `decisions`, `memories`, `description`.",
      );
      expect(briefing).toContain(
        'The team keeps these fields as they are: `harness`, `model`. Do not change them',
      );
      expect(briefed('success')).toContain(
        "may change only the station's `prompt`, `harness`, `model`,",
      );
      expect(briefed('success')).not.toContain('The team keeps');
    });

    it('suggests saving only on what may change', () => {
      expect(briefed('cost')).toContain(
        'without needing to: a cheaper model or a lower effort, a shorter prompt, fewer tools or skills.',
      );
      expect(keeping('cost', 'model', 'skills')).toContain(
        'without needing to: a lower effort, a shorter prompt, fewer tools.',
      );
      expect(
        keeping('cost', 'model', 'effort', 'prompt', 'tools', 'skills'),
      ).toContain('without needing to.\n');
    });

    it('offers no other effort for a cheaper model when it keeps the effort', () => {
      const pattern = {
        shows: 'Runs cost more than they used to',
        reproduction: null,
        runs: [],
        provesOnCanary: false,
        ladder: ['claude-haiku-5-5'],
      };

      expect(briefed('pattern', [], [], pattern)).toContain(
        "changes only the block's `model`, and its `effort` where that model needs another.",
      );
      expect(briefed('pattern', [], [], pattern, [], ['effort'])).toContain(
        "changes only the block's `model`. Spotlight",
      );
    });
  });
});
