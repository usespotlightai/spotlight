import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { factsOf } from '@change-review/domain/services/diff-facts';
import { StackProposal } from '@change-review/domain/services/stack-proposal';
import {
  Diff,
  type DiffFileStatus,
  type UnnamedFile,
} from '@change-review/domain/value-objects/diff.vo';
import type { ProposedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { describe, expect, it } from 'vitest';

const READING: CodeReading = {
  classOf: () => 'source',
  reads: () => true,
  definitionsIn: () => [],
  importsIn: () => [],
};

const file = (
  path: string,
  status: DiffFileStatus,
  previousPath: string | null = null,
): UnnamedFile => ({
  path,
  previousPath,
  status,
  binary: false,
  hunks: [
    {
      oldStart: status === 'added' ? 0 : 1,
      oldLines: status === 'added' ? 0 : 1,
      newStart: status === 'deleted' ? 0 : 1,
      newLines: status === 'deleted' ? 0 : 1,
      patch:
        status === 'added'
          ? `@@ -0,0 +1 @@\n+new ${path}`
          : status === 'deleted'
            ? `@@ -1 +0,0 @@\n-old ${path}`
            : `@@ -1 +1 @@\n-old ${path}\n+new ${path}`,
    },
  ],
});

const replacementsOf = (...files: UnnamedFile[]) =>
  factsOf(Diff.from(files), READING)
    .links.filter(({ kind }) => kind === 'replaces')
    .map(({ from, to, because }) => ({ from, to, because }));

const cohortOf = (
  title: string,
  layers: readonly (readonly [hunk: string, path: string])[],
): ProposedCohort => ({
  kind: 'change',
  title,
  intent: 'Uses the shared settings',
  joinedBecause: 'One change',
  layers: layers.map(([hunk, path]) => ({
    title: `Change ${path}`,
    summary: `Changes ${path}`,
    dependsOn: [],
    hunks: [{ hunk: HunkId.of(hunk) }],
    notes: [{ path, note: 'Why' }],
    questions: [],
  })),
});

describe('What replaces a file', () => {
  const [h1, h2] = [HunkId.of('h1'), HunkId.of('h2')];

  it('is a symlink at the path of the file', () => {
    expect(
      replacementsOf(file('config', 'deleted'), file('config', 'added')),
    ).toEqual([{ from: h2, to: h1, because: ['config'] }]);
  });

  it('is a file in a folder that has the name of the file', () => {
    expect(
      replacementsOf(
        file('config', 'deleted'),
        file('config/deep/app.ts', 'added'),
      ),
    ).toEqual([{ from: h2, to: h1, because: ['config'] }]);
  });

  it('is a file that has the name of the folder', () => {
    expect(
      replacementsOf(file('config/app.ts', 'deleted'), file('config', 'added')),
    ).toEqual([{ from: h2, to: h1, because: ['config/app.ts'] }]);
  });

  it('is a file at the path that a rename left', () => {
    expect(
      replacementsOf(
        file('new.ts', 'renamed', 'old.ts'),
        file('old.ts', 'added'),
      ),
    ).toEqual([{ from: h2, to: h1, because: ['old.ts'] }]);
  });

  it('is not a file whose name only starts the same', () => {
    expect(
      replacementsOf(
        file('config', 'deleted'),
        file('config.ts', 'added'),
        file('configs/app.ts', 'added'),
      ),
    ).toEqual([]);
  });

  it('is not the file itself where a rename puts it in a folder of its old name', () => {
    expect(replacementsOf(file('config/app', 'renamed', 'config'))).toEqual([]);
  });
});

describe('A stack with a file that becomes a symlink', () => {
  const diff = Diff.from([file('config', 'deleted'), file('config', 'added')]);
  const facts = factsOf(diff, READING);

  it('gets both hunks in one layer where the draft splits them', () => {
    const stack = StackProposal.accepted({
      diff,
      facts,
      cohorts: [
        cohortOf('Settings', [
          ['h1', 'config'],
          ['h2', 'config'],
        ]),
      ],
    });

    expect(
      stack.flatMap(({ layers }) =>
        layers.map(({ hunks }) => hunks.map(({ hunk }) => hunk).sort()),
      ),
    ).toEqual([['h1', 'h2']]);
  });

  it('is rejected where the draft puts them in two cohorts', () => {
    const split = () =>
      StackProposal.accepted({
        diff,
        facts,
        cohorts: [
          cohortOf('Old settings', [['h1', 'config']]),
          cohortOf('New settings', [['h2', 'config']]),
        ],
      });

    expect(split).toThrow(InvalidChangeStackError);
    expect(split).toThrow(
      'h2 replaces config, which h1 removes, so they belong in the same layer',
    );
  });
});
