import { DiffTooLargeError } from '@change-review/domain/exceptions/diff-too-large.error';
import { InvalidDiffError } from '@change-review/domain/exceptions/invalid-diff.error';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { describe, expect, it } from 'vitest';

const file = (path: string, ...ids: string[]): DiffFile => ({
  path,
  previousPath: null,
  status: 'modified',
  binary: false,
  hunks: ids.map((id) => ({
    id: HunkId.of(id),
    oldStart: 1,
    oldLines: 1,
    newStart: 1,
    newLines: 1,
    patch: '@@ -1 +1 @@\n-before\n+after',
  })),
});

describe('Diff', () => {
  it('finds the file a hunk belongs to', () => {
    const diff = Diff.of([file('a.ts', 'h1'), file('b.ts', 'h2', 'h3')]);

    expect(diff.hunks.map((hunk) => hunk.id)).toEqual(['h1', 'h2', 'h3']);
    expect(diff.fileOf(HunkId.of('h3'))?.path).toBe('b.ts');
    expect(diff.fileOf(HunkId.of('h99'))).toBeNull();
  });

  it('rejects no files, a file with nothing to place, and a hunk named twice', () => {
    expect(() => Diff.of([])).toThrow(InvalidDiffError);
    expect(() => Diff.of([file('a.ts')])).toThrow(InvalidDiffError);
    expect(() => Diff.of([file('a.ts', 'h1'), file('b.ts', 'h1')])).toThrow(
      InvalidDiffError,
    );
  });

  it('says a diff of more hunks or text than its limit is too large', () => {
    const ids = Array.from({ length: 2_001 }, (_, at) => `h${at + 1}`);

    expect(() => Diff.of([file('a.ts', ...ids)])).toThrow(DiffTooLargeError);
    expect(Diff.of([file('a.ts', ...ids.slice(1))]).hunks).toHaveLength(2_000);
    expect(() => Diff.readable('x'.repeat(6 * 1024 * 1024 + 1))).toThrow(
      DiffTooLargeError,
    );
    expect(Diff.readable('x'.repeat(6 * 1024 * 1024))).toHaveLength(
      6 * 1024 * 1024,
    );
  });

  describe('with stand-ins for secret values', () => {
    const STAND_IN = 'spotlight-egress:KEY';
    const holding = (patch: string, path = 'a.ts'): Diff =>
      Diff.of([
        {
          ...file(path, 'h1'),
          hunks: file(path, 'h1').hunks.map((hunk) => ({ ...hunk, patch })),
        },
      ]).redactedWith([STAND_IN]);

    it.each([' ', '+', '-'])(
      'is redacted where a line that starts with "%s" holds one',
      (sign) => {
        expect(
          holding(`@@ -1,2 +1,2 @@\n${sign}KEY=${STAND_IN}\n-a\n+b`).redacted,
        ).toBe(true);
      },
    );

    it('is redacted where the path of a file holds one', () => {
      expect(holding('@@ -1 +1 @@\n-a\n+b', `${STAND_IN}.ts`).redacted).toBe(
        true,
      );
    });

    it('is not redacted where only the heading of a hunk holds one, which git passes over', () => {
      expect(holding(`@@ -1 +1 @@ KEY=${STAND_IN}\n-a\n+b`).redacted).toBe(
        false,
      );
    });

    it('marks only the hunks that hold one', () => {
      const diff = Diff.of([file('a.ts', 'h1'), file(STAND_IN, 'h2')]);

      expect(
        diff.redactedWith([STAND_IN]).hunks.map((hunk) => hunk.redacted),
      ).toEqual([undefined, true]);
      expect(diff.redactedWith([]).redacted).toBe(false);
      expect(diff.redactedWith(['']).redacted).toBe(false);
    });
  });

  it('equals a diff of the same files and hunks', () => {
    const diff = Diff.of([file('a.ts', 'h1')]);

    expect(diff.equals(Diff.of([file('a.ts', 'h1')]))).toBe(true);
    expect(diff.equals(Diff.of([file('b.ts', 'h1')]))).toBe(false);
  });
});
