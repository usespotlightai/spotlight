import { uncheckedFilesIn } from '@change-review/domain/services/unchecked-files';
import { Diff, type DiffFile } from '@change-review/domain/value-objects/diff.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { describe, expect, it } from 'vitest';

const file = (path: string, more: Partial<DiffFile> = {}): DiffFile => ({
  path,
  previousPath: null,
  status: 'modified',
  binary: false,
  hunks: [
    {
      id: HunkId.of(path),
      oldStart: 0,
      oldLines: 0,
      newStart: 0,
      newLines: 0,
      patch: '',
    },
  ],
  ...more,
});

describe('uncheckedFilesIn', () => {
  it('names the binary files whose content the runner left out, and the submodules', () => {
    expect(
      uncheckedFilesIn(Diff.of([
        file('app.ts'),
        file('run.sh', { modes: { before: '100755', after: '100755' } }),
        file('key.bin', { binary: true }),
        file('logo.png', { binary: true, binaryPatch: 'GIT binary patch\n' }),
        file('vendor', { modes: { before: '160000', after: '160000' } }),
        file('added', {
          status: 'added',
          modes: { before: null, after: '160000' },
        }),
      ])),
    ).toEqual({ contents: ['key.bin'], submodules: ['vendor', 'added'] });
  });
});
