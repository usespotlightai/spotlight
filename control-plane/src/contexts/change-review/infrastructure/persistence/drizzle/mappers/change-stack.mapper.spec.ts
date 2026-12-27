import type {
  RemovedLayer,
  StackCohort,
} from '@change-review/domain/value-objects/stack-cohort.vo';
import {
  CohortId,
  LayerId,
} from '@change-review/domain/value-objects/stack-ids';
import { GitDiffReader } from '@change-review/infrastructure/change-stacks/git-diff.reader';
import {
  binaryPatchRows,
  diffOf,
  fileRows,
  stageOf,
} from '@change-review/infrastructure/persistence/drizzle/mappers/change-stack.mapper';
import { describe, expect, it } from 'vitest';

const DONE = new Date('2026-10-02T09:00:00.000Z');
const LAYOUT = { cohorts: [], removed: [] };
const COHORT: StackCohort = {
  id: CohortId.of('c1'),
  kind: 'change',
  title: 'Add the table',
  intent: 'Store the rows',
  joinedBecause: null,
  layers: [],
};
const REMOVED: RemovedLayer = {
  previous: LayerId.of('c1.l1'),
  cohort: 'Old',
  title: 'Gone',
};

describe('stageOf', () => {
  it('takes back a stack generating, ready, being redrafted or failed', () => {
    expect(
      stageOf({
        state: 'generating',
        failure: null,
        completedAt: null,
        redrafting: false,
        held: false,
        ...LAYOUT,
      }),
    ).toEqual({ kind: 'generating', held: false });
    expect(
      stageOf({
        state: 'ready',
        failure: null,
        completedAt: DONE,
        redrafting: true,
        held: false,
        ...LAYOUT,
      }),
    ).toEqual({
      kind: 'ready',
      completedAt: DONE,
      redrafting: true,
      ...LAYOUT,
    });
    expect(
      stageOf({
        state: 'failed',
        failure: 'broke-rules',
        completedAt: DONE,
        redrafting: false,
        held: false,
        ...LAYOUT,
      }),
    ).toEqual({ kind: 'failed', completedAt: DONE, failure: 'broke-rules' });
  });

  it('rejects a stack completed while generating, or generating with no end once completed', () => {
    expect(() =>
      stageOf({
        state: 'generating',
        failure: null,
        completedAt: DONE,
        redrafting: false,
        held: false,
        ...LAYOUT,
      }),
    ).toThrow('is completed and generating at once');
    expect(() =>
      stageOf({
        state: 'ready',
        failure: null,
        completedAt: null,
        redrafting: false,
        held: false,
        ...LAYOUT,
      }),
    ).toThrow('is completed and generating at once');
  });

  it('rejects a stack that failed without saying why, or says why while not failed', () => {
    expect(() =>
      stageOf({
        state: 'failed',
        failure: null,
        completedAt: DONE,
        redrafting: false,
        held: false,
        ...LAYOUT,
      }),
    ).toThrow('has a failure that does not match its state');
    expect(() =>
      stageOf({
        state: 'ready',
        failure: 'not-generated',
        completedAt: DONE,
        redrafting: false,
        held: false,
        ...LAYOUT,
      }),
    ).toThrow('has a failure that does not match its state');
  });

  it('takes back a held stack only while it is generating', () => {
    expect(
      stageOf({
        state: 'generating',
        failure: null,
        completedAt: null,
        redrafting: false,
        held: true,
        ...LAYOUT,
      }),
    ).toEqual({ kind: 'generating', held: true });
    expect(() =>
      stageOf({
        state: 'ready',
        failure: null,
        completedAt: DONE,
        redrafting: false,
        held: true,
        cohorts: [COHORT],
        removed: [],
      }),
    ).toThrow('is held back from drafting, yet is already drafted');
  });

  it('rejects a stack redrafted while it is not ready', () => {
    expect(() =>
      stageOf({
        state: 'failed',
        failure: 'not-generated',
        completedAt: DONE,
        redrafting: true,
        held: false,
        ...LAYOUT,
      }),
    ).toThrow('is redrafted while failed');
    expect(() =>
      stageOf({
        state: 'generating',
        failure: null,
        completedAt: null,
        redrafting: true,
        held: false,
        ...LAYOUT,
      }),
    ).toThrow('is redrafted while generating');
  });

  it('rejects a stack with cohorts before it is ready', () => {
    expect(() =>
      stageOf({
        state: 'generating',
        failure: null,
        completedAt: null,
        redrafting: false,
        held: false,
        cohorts: [COHORT],
        removed: [],
      }),
    ).toThrow('is still generating, yet already has cohorts');
    expect(() =>
      stageOf({
        state: 'failed',
        failure: 'not-generated',
        completedAt: DONE,
        redrafting: false,
        held: false,
        cohorts: [COHORT],
        removed: [],
      }),
    ).toThrow('failed, yet has cohorts');
  });

  it('rejects a stack that removes layers before it is ready', () => {
    expect(() =>
      stageOf({
        state: 'generating',
        failure: null,
        completedAt: null,
        redrafting: false,
        held: false,
        cohorts: [],
        removed: [REMOVED],
      }),
    ).toThrow('removes layers while generating');
    expect(() =>
      stageOf({
        state: 'failed',
        failure: 'not-generated',
        completedAt: DONE,
        redrafting: false,
        held: false,
        cohorts: [],
        removed: [REMOVED],
      }),
    ).toThrow('removes layers while failed');
  });
});

describe('fileRows', () => {
  it('keeps the modes, line ends and binary patches of a diff', () => {
    const { diff } = new GitDiffReader().read(
      [
        'diff --git a/run.cmd b/run.cmd',
        'old mode 100644',
        'new mode 100755',
        '--- a/run.cmd',
        '+++ b/run.cmd',
        '@@ -1 +1 @@',
        '-one\r',
        '+two\r',
        'diff --git a/plain.txt b/plain.txt',
        'index 2222222..3333333 100644',
        '--- a/plain.txt',
        '+++ b/plain.txt',
        '@@ -1 +1 @@',
        '-one',
        '+two',
        'diff --git a/a.png b/a.png',
        'new file mode 100644',
        'index 0000000..1111111',
        'GIT binary patch',
        'literal 2',
        'Jcmd1h0ssK!0C)fZ',
        '',
        '',
      ].join('\n'),
    );
    const files = structuredClone(fileRows(diff.files));
    const stored = diffOf(files, structuredClone(binaryPatchRows(diff.files)));

    expect(JSON.stringify(files)).not.toContain('GIT binary patch');

    expect(stored.equals(diff)).toBe(true);
    expect(stored.files.map(({ modes }) => modes)).toEqual([
      { before: '100644', after: '100755' },
      undefined,
      undefined,
    ]);
    expect(stored.files[2]).toMatchObject({
      binary: true,
      binaryPatch:
        'index 0000000..1111111\nGIT binary patch\nliteral 2\nJcmd1h0ssK!0C)fZ\n',
    });
    expect(stored.hunks[0]?.patch).toBe('@@ -1 +1 @@\n-one\r\n+two\r');
  });
});
