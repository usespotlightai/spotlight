import { execFile } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { addedUp } from '@change-review/infrastructure/change-stacks/added-up.fake-spec';
import { GitDiffReader } from '@change-review/infrastructure/change-stacks/git-diff.reader';
import { GitPatchWriter } from '@change-review/infrastructure/change-stacks/git-patch.writer';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const NEUTRAL = [
  'GIT_CONFIG_GLOBAL=/dev/null',
  'GIT_CONFIG_SYSTEM=/dev/null',
  'GIT_AUTHOR_NAME=Spotlight',
  'GIT_AUTHOR_EMAIL=noreply@example.com',
  'GIT_COMMITTER_NAME=Spotlight',
  'GIT_COMMITTER_EMAIL=noreply@example.com',
];

const git = (dir: string, args: string[], input = ''): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile(
      'env',
      [...NEUTRAL, 'git', '-C', dir, ...args],
      { encoding: 'utf8', maxBuffer: 1 << 28 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`git ${args[0]}: ${stderr}`));
        } else {
          resolve(stdout);
        }
      },
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input);
  });

const put = async (
  dir: string,
  path: string,
  body: string | Buffer,
  mode = 0o644,
): Promise<void> => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), body);
  await chmod(join(dir, path), mode);
};

type Edit = (dir: string) => Promise<unknown>;

let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'git-round-trip-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const changed = async (before: Edit, after: Edit) => {
  const dir = await mkdtemp(join(root, 'case-'));
  await git(dir, ['init', '--quiet']);
  await put(dir, 'untouched.txt', 'untouched\n');
  await before(dir);
  await git(dir, ['add', '--all']);
  await git(dir, ['commit', '--quiet', '--message', 'base']);

  await after(dir);
  await git(dir, ['add', '--all']);
  const want = await git(dir, ['ls-files', '--stage']);
  const text = await git(dir, [
    'diff',
    '--cached',
    '-M',
    '--unified=100000',
    '--binary',
    'HEAD',
  ]);
  const { diff } = new GitDiffReader().read(text);

  const applied = async (hunks: readonly string[]): Promise<string> => {
    await git(dir, ['reset', '--quiet', '--hard', 'HEAD']);
    await git(dir, ['clean', '-ffdqx']);
    await git(
      dir,
      ['apply', '--whitespace=nowarn', '-'],
      addedUp(new GitPatchWriter().filesOf(diff), new Set(hunks)),
    );
    await git(dir, ['add', '--all']);

    return git(dir, ['ls-files', '--stage']);
  };

  return { dir, diff, want, applied, hunks: diff.hunks.map(({ id }) => id) };
};

const LONG = Array.from({ length: 30 }, (_, at) => `line ${at}\n`).join('');
const EDITED = LONG.replace('line 5\n', 'five\n');
const crlf = (text: string) => text.replaceAll('\n', '\r\n');
const nothing: Edit = async () => undefined;

const CASES: readonly [string, Edit, Edit][] = [
  ['an edit', (d) => put(d, 'a.ts', LONG), (d) => put(d, 'a.ts', EDITED)],
  [
    'two edits far apart',
    (d) => put(d, 'a.ts', LONG),
    (d) => put(d, 'a.ts', EDITED.replace('line 25\n', 'one\ntwo\n')),
  ],
  [
    'an edit of a file with CRLF line ends',
    (d) => put(d, 'a.cs', crlf(LONG)),
    (d) => put(d, 'a.cs', crlf(EDITED)),
  ],
  [
    'a new file with CRLF line ends',
    nothing,
    (d) => put(d, 'a.cs', crlf(LONG)),
  ],
  [
    'line ends changed from CRLF to LF',
    (d) => put(d, 'a.cs', crlf(LONG)),
    (d) => put(d, 'a.cs', LONG),
  ],
  [
    'a file that mixes line ends',
    (d) => put(d, 'a.cs', `a\r\nb\nc\rd\r\n`),
    (d) => put(d, 'a.cs', `a\r\nB\nc\rd\n`),
  ],
  [
    'a file whose attributes check it out with CRLF',
    async (d) => {
      await put(d, '.gitattributes', '*.cs text eol=crlf\n');
      await put(d, 'a.cs', crlf(LONG));
    },
    (d) => put(d, 'a.cs', crlf(EDITED)),
  ],
  [
    'a path outside ASCII',
    (d) => put(d, 'docs/café 日本.md', LONG),
    (d) => put(d, 'docs/café 日本.md', EDITED),
  ],
  [
    'a path with spaces',
    (d) => put(d, 'my docs/a b.md', LONG),
    (d) => put(d, 'my docs/a b.md', EDITED),
  ],
  [
    'a path with a quote, a tab and a backslash',
    (d) => put(d, 'a"b\tc\\d.md', LONG),
    (d) => put(d, 'a"b\tc\\d.md', EDITED),
  ],
  [
    'a new empty file at a path that ends in a space',
    nothing,
    (d) => put(d, 'empty ', ''),
  ],
  [
    'a new empty file at a path with " b/" in it',
    nothing,
    (d) => put(d, 'a b/c b/d.md', ''),
  ],
  [
    'a rename between quoted paths',
    (d) => put(d, 'café.md', LONG),
    (d) => rename(join(d, 'café.md'), join(d, 'thé\t.md')),
  ],
  [
    'a new executable file',
    nothing,
    (d) => put(d, 'run.sh', '#!/bin/sh\n', 0o755),
  ],
  [
    'a deleted executable file',
    (d) => put(d, 'run.sh', '#!/bin/sh\n', 0o755),
    (d) => rm(join(d, 'run.sh')),
  ],
  [
    'an edit of an executable file',
    (d) => put(d, 'run.sh', LONG, 0o755),
    (d) => put(d, 'run.sh', EDITED, 0o755),
  ],
  [
    'only a mode',
    (d) => put(d, 'run.sh', LONG),
    (d) => put(d, 'run.sh', LONG, 0o755),
  ],
  [
    'a mode and an edit',
    (d) => put(d, 'run.sh', LONG, 0o755),
    (d) => put(d, 'run.sh', EDITED),
  ],
  [
    'a rename and a mode',
    (d) => put(d, 'a.sh', LONG),
    async (d) => {
      await rm(join(d, 'a.sh'));
      await put(d, 'b.sh', LONG, 0o755);
    },
  ],
  ['a new symlink', nothing, (d) => symlink('untouched.txt', join(d, 'link'))],
  [
    'a symlink to elsewhere',
    (d) => symlink('untouched.txt', join(d, 'link')),
    async (d) => {
      await rm(join(d, 'link'));
      await symlink('elsewhere', join(d, 'link'));
    },
  ],
  [
    'a file that becomes a symlink',
    (d) => put(d, 'a.ts', LONG),
    async (d) => {
      await rm(join(d, 'a.ts'));
      await symlink('untouched.txt', join(d, 'a.ts'));
    },
  ],
  [
    'a file that becomes a directory',
    (d) => put(d, 'a', LONG),
    async (d) => {
      await rm(join(d, 'a'));
      await put(d, 'a/index.ts', 'new\n');
    },
  ],
  [
    'a directory that becomes a file',
    async (d) => {
      await put(d, 'a/one.ts', LONG);
      await put(d, 'a/two.ts', 'two\n');
    },
    async (d) => {
      await rm(join(d, 'a'), { recursive: true });
      await put(d, 'a', 'new\n');
    },
  ],
  [
    'an edit above a blank last line',
    (d) => put(d, 'a.md', 'one\ntwo\n\n'),
    (d) => put(d, 'a.md', 'ONE\ntwo\n\n'),
  ],
  [
    'blank lines added at the end',
    (d) => put(d, 'a.md', 'one\n'),
    (d) => put(d, 'a.md', 'one\n\n\n'),
  ],
  [
    'a last line that ends in spaces',
    (d) => put(d, 'a.md', 'one\n'),
    (d) => put(d, 'a.md', 'one\ntwo  \n'),
  ],
  [
    'a last line with no line end',
    (d) => put(d, 'a.md', 'one\ntwo'),
    (d) => put(d, 'a.md', 'one\n2'),
  ],
  [
    'a line end added to the last line',
    (d) => put(d, 'a.md', 'one\ntwo'),
    (d) => put(d, 'a.md', 'one\ntwo\n'),
  ],
  [
    'a rename',
    (d) => put(d, 'a.ts', LONG),
    (d) => rename(join(d, 'a.ts'), join(d, 'b.ts')),
  ],
  [
    'a rename and an edit',
    (d) => put(d, 'a.ts', LONG),
    async (d) => {
      await rm(join(d, 'a.ts'));
      await put(d, 'b.ts', EDITED);
    },
  ],
  ['a new empty file', nothing, (d) => put(d, 'pkg/__init__.py', '')],
  ['a deleted file', (d) => put(d, 'a.ts', LONG), (d) => rm(join(d, 'a.ts'))],
  [
    'lines that look like headers of a diff',
    (d) => put(d, 'a.sql', '-- one\n-- two\n++ x\ndiff --git a/a b/a\n'),
    (d) => put(d, 'a.sql', '-- two\n++ y\ndiff --git a/b b/b\n@@ -1 +1 @@\n'),
  ],
  [
    'a form feed and U+2028 in the text',
    (d) => put(d, 'a.txt', 'a\u2028b\n\fc\nd\n'),
    (d) => put(d, 'a.txt', 'a\u2028b\n\fc\nD\n'),
  ],
  [
    'an edit of text whose attributes hide its diff',
    async (d) => {
      await put(d, '.gitattributes', '*.lock -diff\n');
      await put(d, 'x.lock', LONG);
    },
    (d) => put(d, 'x.lock', EDITED),
  ],
  [
    'a new binary file',
    nothing,
    (d) => put(d, 'a.png', Buffer.from([0, 1, 2, 0, 255, 0])),
  ],
  [
    'a deleted binary file',
    (d) => put(d, 'a.png', Buffer.from([0, 1, 2, 0, 255, 0])),
    (d) => rm(join(d, 'a.png')),
  ],
  [
    'an edit of a binary file that is executable',
    (d) => put(d, 'tool', Buffer.from([0, 1, 2, 0, 255, 0]), 0o755),
    (d) => put(d, 'tool', Buffer.from([0, 1, 3, 0, 254, 0]), 0o755),
  ],
  [
    'a rename and an edit of a binary file',
    (d) => put(d, 'a.bin', Buffer.from(`\0${LONG}`)),
    async (d) => {
      await rm(join(d, 'a.bin'));
      await put(d, 'b.bin', Buffer.from(`\0${EDITED}`));
    },
  ],
  [
    'a line of five megabytes that stays',
    (d) => put(d, 'a.js', `one\n${'x'.repeat(5 * 1024 * 1024)}\n`),
    (d) => put(d, 'a.js', `ONE\n${'x'.repeat(5 * 1024 * 1024)}\n`),
  ],
];

describe(
  'A git diff read and written back as a patch',
  { timeout: 60_000 },
  () => {
    it.concurrent.each(CASES)(
      'gives the same files for %s',
      async (...given) => {
        const { want, applied, hunks } = await changed(given[1], given[2]);

        expect(await applied(hunks)).toBe(want);
      },
    );

    it('names the commit a submodule moves to', async () => {
      const commit = (digit: string) => digit.repeat(40);
      const at =
        (digit: string): Edit =>
        (d) =>
          git(d, [
            'update-index',
            '--add',
            '--cacheinfo',
            `160000,${commit(digit)},vendor`,
          ]);
      const dir = await mkdtemp(join(root, 'case-'));
      await git(dir, ['init', '--quiet']);
      await at('1')(dir);
      await git(dir, ['commit', '--quiet', '--message', 'base']);
      await at('2')(dir);
      const { diff } = new GitDiffReader().read(
        await git(dir, ['diff', '--cached', 'HEAD']),
      );
      await at('1')(dir);

      await git(
        dir,
        ['apply', '--cached', '-'],
        addedUp(new GitPatchWriter().filesOf(diff), new Set(['h1'])),
      );

      expect(await git(dir, ['ls-files', '--stage'])).toBe(
        `160000 ${commit('2')} 0\tvendor\n`,
      );
    });

    it('puts a hunk in its own place when an earlier one is left out', async () => {
      const block = 'on:\n  a\n  b\n  c\n  d\n';
      const text = (first: string, ninth: string) =>
        [first, ...Array<string>(7).fill(block), ninth, block, block].join('');
      const grown = `${'new\n'.repeat(5)}${block}`;
      const edited = block.replace('c', 'C');
      const { dir, want, applied } = await changed(
        (d) => put(d, 'a.yml', text(block, block)),
        (d) => put(d, 'a.yml', text(grown, edited)),
      );

      expect(await applied(['h1', 'h2'])).toBe(want);

      const got = await applied(['h2']);
      await put(dir, 'a.yml', text(block, edited));
      await git(dir, ['add', '--all']);

      expect(got).toBe(await git(dir, ['ls-files', '--stage']));
    });

    it('gives the files of each part of any change', async () => {
      const line = fc.constantFrom(
        '',
        ' ',
        'a',
        'b',
        '-- a',
        '++ b',
        'é\t ',
        '\r',
      );
      const end = fc.constantFrom('\n', '\r\n');
      const gap = fc.array(line, { minLength: 7, maxLength: 12 });
      const edit = fc.record({
        gap,
        removed: fc.array(line, { maxLength: 3 }),
        added: fc.uniqueArray(fc.constantFrom('NEW 1', 'NEW 2 ', 'NEW\t3'), {
          minLength: 1,
          maxLength: 3,
        }),
      });
      const file = fc.record({
        name: fc.constantFrom('a.ts', 'é b.ts', '"q".ts', 'x b/y.ts'),
        executable: fc.boolean(),
        end,
        endsInLine: fc.boolean(),
        edits: fc.array(edit, { minLength: 1, maxLength: 4 }),
        tail: gap,
        chosen: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
      });
      type File = typeof file extends fc.Arbitrary<infer T> ? T : never;

      const textOf = (each: File, isMade: (at: number) => boolean): string =>
        [
          ...each.edits.flatMap(({ gap: above, removed, added }, at) => [
            ...above,
            ...(isMade(at) ? added : removed),
          ]),
          ...each.tail,
          'end',
        ].join(each.end) + (each.endsInLine ? each.end : '');
      const writing =
        (
          files: readonly File[],
          isMade: (each: File, at: number) => boolean,
        ): Edit =>
        (d) =>
          Promise.all(
            files.map((each, place) =>
              put(
                d,
                `${place}/${each.name}`,
                textOf(each, (at) => isMade(each, at)),
                each.executable ? 0o755 : 0o644,
              ),
            ),
          );

      await fc.assert(
        fc.asyncProperty(
          fc.array(file, { minLength: 1, maxLength: 5 }),
          async (files) => {
            const { dir, diff, want, applied, hunks } = await changed(
              writing(files, () => false),
              writing(files, () => true),
            );
            expect(await applied(hunks)).toBe(want);

            const some = diff.files.flatMap((each) => {
              const from = files[Number(each.path.split('/')[0])];

              return each.hunks.filter((_, at) => from.chosen[at]);
            });
            expect(diff.hunks).toHaveLength(
              files.reduce((total, each) => total + each.edits.length, 0),
            );
            if (some.length === 0) {
              return;
            }

            const got = await applied(some.map(({ id }) => id));
            await writing(files, (each, at) => each.chosen[at] ?? false)(dir);
            await git(dir, ['add', '--all']);
            expect(got).toBe(await git(dir, ['ls-files', '--stage']));
          },
        ),
        { numRuns: 15 },
      );
    });
  },
);
