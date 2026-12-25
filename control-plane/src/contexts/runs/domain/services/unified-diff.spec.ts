import { hunksOfDiff } from '@runs/domain/services/unified-diff';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

const diff = [
  'diff --git a/src/db.ts b/src/db.ts',
  'index 1111111..2222222 100644',
  '--- a/src/db.ts',
  '+++ b/src/db.ts',
  '@@ -1,3 +1,3 @@ export type Db',
  ' keep',
  '--- a removed line that looks like a header',
  '+++ an added one',
  '@@ -10 +10,2 @@',
  ' ten',
  '+eleven',
  '\\ No newline at end of file',
  'diff --git a/gone.ts b/gone.ts',
  'deleted file mode 100644',
  '--- a/gone.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-gone',
  'diff --git a/logo.png b/logo.png',
  'Binary files a/logo.png and b/logo.png differ',
].join('\n');

describe('hunksOfDiff', () => {
  it('cuts each file’s hunks, named by their path in the working copy', () => {
    expect(hunksOfDiff('api', diff)).toEqual([
      {
        id: 'api/src/db.ts#1',
        path: 'api/src/db.ts',
        index: 1,
        header: '@@ -1,3 +1,3 @@',
        lines: [
          ' keep',
          '--- a removed line that looks like a header',
          '+++ an added one',
        ],
      },
      {
        id: 'api/src/db.ts#2',
        path: 'api/src/db.ts',
        index: 2,
        header: '@@ -10 +10,2 @@',
        lines: [' ten', '+eleven'],
      },
      {
        id: 'api/gone.ts#1',
        path: 'api/gone.ts',
        index: 1,
        header: '@@ -1 +0,0 @@',
        lines: ['-gone'],
      },
    ]);
  });

  it('reads a name git quoted for its unusual bytes', () => {
    const quoted = [
      'diff --git "a/caf\\303\\251 \\"x\\".ts" "b/caf\\303\\251 \\"x\\".ts"',
      '--- "a/caf\\303\\251 \\"x\\".ts"',
      '+++ "b/caf\\303\\251 \\"x\\".ts"',
      '@@ -1 +1 @@',
      '-a',
      '+b',
    ].join('\n');

    expect(hunksOfDiff('api', quoted).map((each) => each.path)).toEqual([
      'api/café "x".ts',
    ]);
  });

  it('finds nothing in an empty diff', () => {
    expect(hunksOfDiff('api', '')).toEqual([]);
  });

  it('reads a header with many tabs quickly', () => {
    const header = `+++ b/a.ts${'\t'.repeat(65_000)}\rb`;

    expect(
      cpuMsOf(() => hunksOfDiff('api', `--- a/a.ts\n${header}`)),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
