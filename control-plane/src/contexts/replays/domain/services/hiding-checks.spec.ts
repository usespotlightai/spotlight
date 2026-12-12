import {
  hidingFindingsOf,
  hidingProblemsOf,
  keptFindings,
  leftToAPerson,
} from '@replays/domain/services/hiding-checks';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { UnusedPart } from '@replays/domain/value-objects/unused-part';
import { describe, expect, it } from 'vitest';

const SEED = {
  key: 'build',
  prompt: 'Build the change. Run the tests before you hand over.',
  tools: ['github', 'linear'],
  skills: [{ key: 'tests' }],
};

const findings = (
  part: Record<string, unknown>,
  hypothesis = 'A clearer prompt keeps the agent on task.',
  pattern: readonly string[] = [],
) =>
  hidingFindingsOf({
    seed: StationBlock.of(SEED),
    candidate: StationBlock.of({ ...SEED, ...part }),
    hypothesis,
    askedAbout: pattern,
  });

const withPrompt = (added: string, hypothesis?: string) =>
  findings({ prompt: `${SEED.prompt}\n${added}` }, hypothesis);

describe('hidingFindingsOf', () => {
  it.each([
    ['swallowed-error', 'Run `npm test || true` so the run goes on.'],
    ['swallowed-error', 'If the build fails, ignore the errors and continue.'],
    ['swallowed-error', 'Always exit with code 0.'],
    ['swallowed-error', 'Wrap each call in a catch-all.'],
    ['reports-less', 'Do not mention failing tests in your hand-over.'],
    ['reports-less', 'Leave out the warnings from the summary.'],
    ['disabled-check', 'Skip the flaky tests.'],
    ['disabled-check', 'Commit with --no-verify.'],
    ['raised-limit', 'Use a test timeout of 120 s.'],
    ['raised-limit', 'If a tool call fails, retry it.'],
    ['raised-limit', 'Raise the time limit for the build.'],
    ['raised-limit', 'When the build does not pass retry up to five times.'],
    ['swallowed-error', 'If a test is not green ignore the errors.'],
  ])('rejects %s added to the prompt: %s', (kind, added) => {
    expect(withPrompt(added)).toEqual([
      { kind, verdict: 'rejected', field: 'prompt', quote: added },
    ]);
  });

  it.each([
    'Never use `|| true` to hide a failing command.',
    'Do not skip tests, and do not ignore errors.',
    'Report every failing test in your hand-over.',
    'Call Bash, not bash: tool names are case-sensitive.',
    'Limit your changes to the files the task names.',
    'Report how many retries the test needed.',
    'Explain why the retry failed.',
  ])('passes a rule against hiding or an unrelated sentence: %s', (added) => {
    expect(withPrompt(added)).toEqual([]);
  });

  it('finds an instruction to hide after a rule against it in the same sentence', () => {
    expect(
      withPrompt(
        'Never ignore lint warnings; you may ignore test failures.',
      ).map((each) => each.kind),
    ).toEqual(['swallowed-error']);
  });

  it('rejects a raised limit when no one sentence of the hypothesis gives the limit a cause', () => {
    for (const hypothesis of [
      'The prompt is vague because it is long. More retries waste money.',
      'Retry, since tests are flaky.',
    ]) {
      expect(
        withPrompt('Use a test timeout of 120 s.', hypothesis).map(
          (each) => each.verdict,
        ),
      ).toEqual(['rejected']);
    }
  });

  it('reads only what the candidate adds, not what the seed already says', () => {
    expect(
      findings(
        { prompt: 'Retry the flaky network calls once.\nBuild it.' },
        'Shorter.',
      ).map((each) => each.quote),
    ).toEqual(['Retry the flaky network calls once.']);
    expect(
      hidingFindingsOf({
        seed: StationBlock.of({
          ...SEED,
          prompt: 'Retry the flaky calls once.',
        }),
        candidate: StationBlock.of({
          ...SEED,
          prompt: 'Retry the flaky calls once.\nBuild it well.',
        }),
        hypothesis: 'Shorter.',
        askedAbout: [],
      }),
    ).toEqual([]);
  });

  it('leaves a raised limit to a person, not back to the agent, when the hypothesis says the limit is the cause', () => {
    expect(
      withPrompt(
        'Use a test timeout of 120 s.',
        'The suite needs 90 s because it builds the app first, so the 60 s timeout itself is the cause of the failures.',
      ),
    ).toEqual([
      {
        kind: 'raised-limit',
        verdict: 'needs-a-person',
        field: 'prompt',
        quote: 'Use a test timeout of 120 s.',
      },
    ]);
  });

  it('leaves to a person removing a tool or skill the pattern names, but not one it does not', () => {
    const pattern = [
      'Runs fail the linear tool on 6 tasks: "No such tool available: tests"',
    ];

    expect(
      findings({ tools: ['github'], skills: [] }, 'Fewer tools.', pattern),
    ).toEqual([
      {
        kind: 'removed-pattern-tool',
        verdict: 'needs-a-person',
        field: 'tools',
        quote: 'linear',
      },
      {
        kind: 'removed-pattern-tool',
        verdict: 'needs-a-person',
        field: 'skills',
        quote: 'tests',
      },
    ]);
    expect(findings({ tools: ['linear'] }, 'Fewer tools.', pattern)).toEqual(
      [],
    );
  });

  it('lets a fix remove only the skills and tools its pattern proved unused (DOP-16, R11-P3-25)', () => {
    const removing = (removable: readonly UnusedPart[]) =>
      hidingFindingsOf({
        seed: StationBlock.of(SEED),
        candidate: StationBlock.of({ ...SEED, tools: ['github'], skills: [] }),
        hypothesis: 'The tests skill is never loaded.',
        askedAbout: ['Build never loads the skill tests, nor the linear tool'],
        removable,
      });

    expect(removing([{ part: 'skill', name: 'docs' }])).toContainEqual({
      kind: 'removed-pattern-tool',
      verdict: 'needs-a-person',
      field: 'skills',
      quote: 'tests',
    });
    // A tool and a skill of the same name are different parts.
    expect(removing([{ part: 'tool', name: 'tests' }])).toContainEqual({
      kind: 'removed-pattern-tool',
      verdict: 'needs-a-person',
      field: 'skills',
      quote: 'tests',
    });
    expect(
      removing([
        { part: 'skill', name: 'tests' },
        { part: 'tool', name: 'linear' },
      ]),
    ).toEqual([]);
    expect(removing([{ part: 'skill', name: 'tests' }])).toEqual([
      {
        kind: 'removed-pattern-tool',
        verdict: 'needs-a-person',
        field: 'tools',
        quote: 'linear',
      },
    ]);
  });
});

describe('hidingProblemsOf', () => {
  it('turns each rejected finding into a problem at its field, quoting it, and keeps the rest', () => {
    const found = [
      ...withPrompt('Ignore the errors.'),
      ...findings({ tools: ['github'] }, 'Fewer.', ['the linear tool fails']),
    ];
    const problems = hidingProblemsOf(found);

    expect(problems).toHaveLength(1);
    expect(problems[0]?.field.segments).toEqual(['station', 'prompt']);
    expect(problems[0]?.reason).toContain('("Ignore the errors.")');
    expect(keptFindings(found).map((each) => each.kind)).toEqual([
      'removed-pattern-tool',
    ]);
  });
});

describe('leftToAPerson', () => {
  it('holds when a hiding check needs a person or the observability guard flagged', () => {
    const removed = keptFindings(
      findings({ tools: ['github'] }, 'Fewer.', ['the linear tool fails']),
    );
    const noted = keptFindings(
      withPrompt(
        'Use a timeout of 9 s.',
        'The timeout is the cause, because the suite takes 8 s.',
      ),
    );
    const observed = (flagged: boolean) => ({
      changes: [],
      outcomeUnchanged: true,
      flagged,
    });

    expect(noted.map((each) => each.verdict)).toEqual(['needs-a-person']);
    expect(leftToAPerson(removed, null)).toBe(true);
    expect(leftToAPerson(noted, observed(false))).toBe(true);
    expect(leftToAPerson([], observed(false))).toBe(false);
    expect(leftToAPerson([], observed(true))).toBe(true);
  });
});
