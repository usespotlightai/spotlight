import type {
  JournalStep,
  RunJournal,
} from '@runs/application/contracts/run-journal.contract';
import {
  changedSinceStartIn,
  fileChangesOf,
  hunksOfRun,
  sameChangeIn,
} from '@runs/application/read-models/file-changes';
import { describe, expect, it } from 'vitest';

const step = (
  change: { path: string | null; before: string; after: string } | null,
): JournalStep => ({
  kind: 'tool',
  text: 'Edit',
  status: 'completed',
  tool: 'edit',
  detail: null,
  ms: 1,
  startedAt: new Date('2026-09-30T10:00:00Z'),
  locations: [],
  input: null,
  output: null,
  change,
});

const journal = (steps: JournalStep[]): RunJournal => ({
  runId: 'run_1',
  attempt: 1,
  firstStep: 0,
  steps,
  spans: [],
  ms: null,
  marks: {
    startedAt: null,
    readyAt: null,
    firstAgentUpdateAt: null,
    lastAgentUpdateAt: null,
    agentStoppedAt: null,
    endedAt: null,
  },
  spent: null,
  runSpend: { known: true, totalCost: null, meteredCost: null },
  egressEnforcement: null,
  activity: null,
  background: [],
  workingCopyDiff: null,
});

describe('fileChangesOf', () => {
  it('keeps each file’s first text before and last text after the run', () => {
    expect(
      fileChangesOf(
        journal([
          step({ path: 'a.ts', before: 'one', after: 'two' }),
          step({ path: 'b.ts', before: '', after: 'new' }),
          step({ path: 'a.ts', before: 'two', after: 'three' }),
        ]),
      ),
    ).toEqual([
      { path: 'a.ts', before: 'one', after: 'three', omitted: false },
      { path: 'b.ts', before: '', after: 'new', omitted: false },
    ]);
  });

  it('leaves out the text of a file too large to send whole', () => {
    expect(
      fileChangesOf(
        journal([
          step({ path: 'big.json', before: '', after: 'x'.repeat(300_000) }),
        ]),
      ),
    ).toEqual([{ path: 'big.json', before: '', after: '', omitted: true }]);
  });

  it('leaves out a file that ends as it began, and changes to no path', () => {
    expect(
      fileChangesOf(
        journal([
          step({ path: 'a.ts', before: 'one', after: 'two' }),
          step({ path: 'a.ts', before: 'two', after: 'one' }),
          step({ path: null, before: 'x', after: 'y' }),
          step(null),
        ]),
      ),
    ).toEqual([]);
  });

  it('leaves out the text of files once a run’s changes have filled their allowance', () => {
    const large = 'x'.repeat(200_000);
    const changes = fileChangesOf(
      journal(
        Array.from({ length: 6 }, (_, at) =>
          step({ path: `file_${at}.ts`, before: '', after: large }),
        ),
      ),
    );

    expect(changes.map((each) => each.omitted)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });
});

describe('hunksOfRun', () => {
  const edited = journal([
    step({ path: '/workspace/api/a.ts', before: 'one\n', after: 'two\n' }),
  ]);
  const diff = [
    'diff --git a/b.ts b/b.ts',
    '--- a/b.ts',
    '+++ b/b.ts',
    '@@ -1 +1 @@',
    '-old',
    '+new',
  ].join('\n');

  it('cuts hunks from the edits of tools when the runner diffed nothing', () => {
    expect(hunksOfRun([edited], ['api']).map((each) => each.id)).toEqual([
      'api/a.ts#1',
    ]);
  });

  it('prefers the last attempt’s diff of the working copy, which also holds what commands changed', () => {
    const diffed = {
      ...edited,
      workingCopyDiff: [
        { path: 'api', diff, changedLines: 2, changedSinceStart: null },
      ],
    };

    expect(
      hunksOfRun([{ ...edited, attempt: 2 }, diffed], ['api']).map(
        (each) => each.id,
      ),
    ).toEqual(['api/a.ts#1']);
    expect(hunksOfRun([{ ...diffed, attempt: 2 }, edited], ['api'])).toEqual([
      {
        id: 'api/b.ts#1',
        path: 'api/b.ts',
        index: 1,
        header: '@@ -1 +1 @@',
        lines: ['-old', '+new'],
      },
    ]);
  });

  it('finds no hunks when the working copy ended as it began', () => {
    expect(
      hunksOfRun(
        [
          {
            ...edited,
            workingCopyDiff: [
              {
                path: 'api',
                diff: '',
                changedLines: 0,
                changedSinceStart: null,
              },
            ],
          },
        ],
        ['api'],
      ),
    ).toEqual([]);
  });
});

describe('changedSinceStartIn', () => {
  const told = (
    attempt: number,
    ...changed: (boolean | null)[]
  ): RunJournal => ({
    ...journal([]),
    attempt,
    workingCopyDiff: changed.map((changedSinceStart, at) => ({
      path: `repo_${at}`,
      diff: '',
      changedLines: 0,
      changedSinceStart,
    })),
  });

  it('reads the last attempt: changed where any checkout changed, unchanged only where every one is told unchanged', () => {
    expect(changedSinceStartIn([told(1, false, true)])).toBe(true);
    expect(changedSinceStartIn([told(1, false, false)])).toBe(false);
    expect(changedSinceStartIn([told(2, false), told(1, true)])).toBe(false);
  });

  it('does not know where the runner did not tell, or journalled no diff', () => {
    expect(changedSinceStartIn([told(1, false, null)])).toBeNull();
    expect(changedSinceStartIn([journal([])])).toBeNull();
    expect(changedSinceStartIn([])).toBeNull();
  });
});

describe('sameChangeIn', () => {
  const left = (
    attempt: number,
    ...diffs: { path: string; diff: string; changedLines?: number }[]
  ): RunJournal => ({
    ...journal([]),
    attempt,
    workingCopyDiff: diffs.map((each) => ({
      path: each.path,
      diff: each.diff,
      changedLines:
        each.changedLines ??
        each.diff.split('\n').filter((line) => /^[+-](?![+-]{2} )/.test(line))
          .length,
      changedSinceStart: null,
    })),
  });
  const change = (at: number, line: string) =>
    `diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -${at} +${at} @@\n context\n-old\n+${line}`;

  it('reads the same change where the last attempts add and remove the same lines in the same files, wherever the hunks start', () => {
    expect(
      sameChangeIn(
        [left(1, { path: 'api', diff: change(1, 'new') })],
        [
          left(2, { path: 'api', diff: change(9, 'new') }),
          left(1, { path: 'api', diff: change(1, 'other') }),
        ],
      ),
    ).toBe(true);
    expect(
      sameChangeIn(
        [left(1, { path: 'api', diff: change(1, 'new') })],
        [left(1, { path: 'api', diff: change(1, 'newer') })],
      ),
    ).toBe(false);
    expect(
      sameChangeIn(
        [left(1, { path: 'api', diff: change(1, 'new') })],
        [
          left(
            1,
            { path: 'api', diff: change(1, 'new') },
            { path: 'web', diff: change(1, 'new') },
          ),
        ],
      ),
    ).toBe(false);
  });

  it('cannot tell where either run journalled no diff, or the runner cut one short', () => {
    expect(
      sameChangeIn([journal([])], [left(1, { path: 'api', diff: '' })]),
    ).toBeNull();
    expect(
      sameChangeIn(
        [left(1, { path: 'api', diff: change(1, 'new'), changedLines: 9 })],
        [left(1, { path: 'api', diff: change(1, 'new'), changedLines: 9 })],
      ),
    ).toBeNull();
  });
});
