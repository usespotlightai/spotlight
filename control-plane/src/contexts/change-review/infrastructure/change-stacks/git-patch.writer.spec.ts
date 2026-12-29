import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PatchFile } from '@change-review/application/ports/patch-writer.port';
import type { Diff } from '@change-review/domain/value-objects/diff.vo';
import { addedUp } from '@change-review/infrastructure/change-stacks/added-up.fake-spec';
import { GitDiffReader } from '@change-review/infrastructure/change-stacks/git-diff.reader';
import { GitPatchWriter } from '@change-review/infrastructure/change-stacks/git-patch.writer';
import { describe, expect, it } from 'vitest';

interface SharedChange {
  readonly diff: string;
  readonly change: {
    readonly files: readonly PatchFile[];
    readonly steps: readonly {
      readonly startsOver: boolean;
      readonly hunks: readonly string[];
    }[];
  };
  readonly patches: readonly string[];
}

const isSharedChange = (value: unknown): value is SharedChange =>
  typeof value === 'object' &&
  value !== null &&
  'diff' in value &&
  typeof value.diff === 'string' &&
  'change' in value &&
  typeof value.change === 'object' &&
  value.change !== null &&
  'files' in value.change &&
  Array.isArray(value.change.files) &&
  'steps' in value.change &&
  Array.isArray(value.change.steps) &&
  'patches' in value &&
  Array.isArray(value.patches);

const sharedChange = (): SharedChange => {
  const written: unknown = JSON.parse(
    readFileSync(
      join(
        __dirname,
        '../../../../../../data-plane/protocol/testdata/stack-change.json',
      ),
      'utf8',
    ),
  );

  if (!isSharedChange(written)) {
    throw new Error('expected the shared stack-change sample');
  }
  return written;
};

const SHARED = sharedChange();

const { diff: DIFF } = new GitDiffReader().read(
  [
    'diff --git a/src/queue.ts b/src/queue.ts',
    '--- a/src/queue.ts',
    '+++ b/src/queue.ts',
    '@@ -1,3 +1,3 @@',
    ' a',
    '-b',
    '+B',
    ' c',
    '@@ -20,3 +20,3 @@',
    ' t',
    '-u',
    '+U',
    ' v',
    'diff --git a/src/new.ts b/src/new.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/new.ts',
    '@@ -0,0 +1 @@',
    '+export const created = true;',
    'diff --git a/old.md b/new.md',
    'similarity index 100%',
    'rename from old.md',
    'rename to new.md',
    'diff --git a/gone.ts b/gone.ts',
    'deleted file mode 100644',
    '--- a/gone.ts',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-export const gone = true;',
    'diff --git a/logo.png b/logo.png',
    'Binary files a/logo.png and b/logo.png differ',
  ].join('\n'),
);

const patchOf = (diff: Diff, hunks: ReadonlySet<string>) =>
  addedUp(new GitPatchWriter().filesOf(diff), hunks);

describe('GitPatchWriter', () => {
  it('writes only the chosen hunks, with each file’s header', () => {
    expect(patchOf(DIFF, new Set(['h2', 'h3']))).toBe(
      [
        'diff --git a/src/queue.ts b/src/queue.ts',
        '--- a/src/queue.ts',
        '+++ b/src/queue.ts',
        '@@ -20,3 +20,3 @@',
        ' t',
        '-u',
        '+U',
        ' v',
        'diff --git a/src/new.ts b/src/new.ts',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/src/new.ts',
        '@@ -0,0 +1,1 @@',
        '+export const created = true;',
        '',
      ].join('\n'),
    );
  });

  it('writes renames, deletions, and nothing for binary files', () => {
    expect(patchOf(DIFF, new Set(['h4', 'h5', 'h6']))).toBe(
      [
        'diff --git a/old.md b/new.md',
        'similarity index 100%',
        'rename from old.md',
        'rename to new.md',
        'diff --git a/gone.ts b/gone.ts',
        'deleted file mode 100644',
        '--- a/gone.ts',
        '+++ /dev/null',
        '@@ -1,1 +0,0 @@',
        '-export const gone = true;',
        '',
      ].join('\n'),
    );
  });

  it('writes the parts that the runner reads, which add up to the same patches there', () => {
    const { diff } = new GitDiffReader().read(SHARED.diff);
    const files = new GitPatchWriter().filesOf(diff);
    const chosen = new Set<string>();

    expect(files).toEqual(SHARED.change.files);
    expect(
      SHARED.change.steps.map((step) => {
        if (step.startsOver) {
          chosen.clear();
        }
        for (const hunk of step.hunks) {
          chosen.add(hunk);
        }

        return addedUp(files, chosen);
      }),
    ).toEqual(SHARED.patches);
  });
});
