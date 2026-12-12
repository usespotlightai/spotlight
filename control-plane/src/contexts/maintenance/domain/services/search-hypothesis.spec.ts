import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { searchHypothesisOf } from '@maintenance/domain/services/search-hypothesis';
import { MAX_HYPOTHESIS_LENGTH } from '@shared-kernel/domain/value-objects/hypothesis-length';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-02T12:00:00.000Z');
const TASKS = ['task_a', 'task_b', 'task_c'];

const loop = aToolCallPattern({
  id: 'pattern_loop',
  detector: 'retry-loop',
  command: 'docs-lint.sh',
  tasks: TASKS,
  at: AT,
  promptAsks: 'Run the docs lint again until it passes.',
});

const linked = (count: number) =>
  Array.from({ length: count }, (_, at) =>
    aToolCallPattern({
      id: `pattern_linked_${at}`,
      detector: 'failing-tool-call',
      command: `docs-lint-${at}.sh`,
      tasks: TASKS,
      at: AT,
    }).linkedTo(
      loop,
      'Same failing command, docs-lint.sh, on the same tasks',
      AT,
    ),
  );

describe('what a station search for a link is asked (R9)', () => {
  it('names each linked pattern, why it is linked and what its runs show', () => {
    const [failing] = linked(1);
    const hypothesis = searchHypothesisOf(loop, null, [failing]);

    expect(hypothesis).toContain(
      `- ${failing.summary} (linked: Same failing command, docs-lint.sh, on the same tasks)`,
    );
    expect(hypothesis).toContain('  - Command: docs-lint-0.sh');
  });

  it('keeps as many linked patterns as fit, and says how many were left out', () => {
    const many = linked(60);
    const hypothesis = searchHypothesisOf(loop, null, many);
    const left = /And (\d+) more linked patterns, left out for length\./.exec(
      hypothesis,
    );

    expect(hypothesis.length).toBeLessThanOrEqual(MAX_HYPOTHESIS_LENGTH);
    expect(hypothesis).toContain(many[0].summary);
    expect(left).not.toBeNull();
    expect(
      many.filter((each) => hypothesis.includes(each.summary)).length +
        Number(left?.[1]),
    ).toBe(60);
  });
});

describe('what a station search for a call Spotlight’s own tools replace is asked (R11-P3-22)', () => {
  it('asks for a config that tells the agents to call Spotlight’s tool instead', () => {
    const gh = aToolCallPattern({
      id: 'pattern_gh',
      detector: 'failing-tool-call',
      command: 'gh pr create',
      error: 'To get started with GitHub CLI, please run: gh auth login',
      tasks: TASKS,
      at: AT,
    });

    expect(searchHypothesisOf(gh, null, [])).toContain(
      'The agents call `gh pr create`, which fails where `spotlight tools call pull-request` works. Find a station config that brings it under 3 tasks: tell the agents, in the prompt or a skill, to call that instead.',
    );
  });
});
