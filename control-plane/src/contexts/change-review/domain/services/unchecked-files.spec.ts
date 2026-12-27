import { uncheckedFilesIn } from '@change-review/domain/services/unchecked-files';
import {
  Diff,
  type UnnamedFile,
} from '@change-review/domain/value-objects/diff.vo';
import { describe, expect, it } from 'vitest';

const file = (path: string, more: Partial<UnnamedFile> = {}): UnnamedFile => ({
  path,
  previousPath: null,
  status: 'modified',
  binary: false,
  hunks: [
    {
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
      uncheckedFilesIn(
        Diff.from([
          file('app.ts'),
          file('run.sh', { modes: { before: '100755', after: '100755' } }),
          file('key.bin', { binary: true }),
          file('logo.png', { binary: true, binaryPatch: 'GIT binary patch\n' }),
          file('vendor', { modes: { before: '160000', after: '160000' } }),
          file('added', {
            status: 'added',
            modes: { before: null, after: '160000' },
          }),
        ]),
      ),
    ).toEqual({ contents: ['key.bin'], submodules: ['vendor', 'added'] });
  });
});
