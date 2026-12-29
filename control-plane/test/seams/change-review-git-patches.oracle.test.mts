// A change as git tells it, read by Spotlight and written back as a patch, for all of its hunks or for some.
//
//   two edits of one file, only the second is chosen
//   // → git applies the patch, and the file has the second edit in its own place and not the first
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { addedUp } from '@change-review/infrastructure/change-stacks/added-up.fake-spec';
import { GitDiffReader } from '@change-review/infrastructure/change-stacks/git-diff.reader';
import { GitPatchWriter } from '@change-review/infrastructure/change-stacks/git-patch.writer';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { git } from '../support/git-repository';
import { noting, orders, saying, seen, sequences } from './histories';

interface Edit {
  readonly above: readonly string[];
  readonly removed: readonly string[];
  readonly added: readonly string[];
  readonly isChosen: boolean;
}

interface File {
  readonly path: string;
  readonly isExecutable: boolean;
  readonly end: '\n' | '\r\n';
  readonly endsInLine: boolean;
  readonly edits: readonly Edit[];
  readonly below: readonly string[];
}

type Change = readonly File[];

const LINES = ['', ' ', 'a', 'b', '-- a', '++ b', 'é\t ', '\r'] as const;
const NAMES = ['a.ts', 'é b.ts', '"q".ts', 'x b/y.ts'] as const;
const REMOVED = sequences(LINES, 3);
const ADDED = orders(['NEW 1', 'NEW 2 ', 'NEW\t3']).filter(
  (each) => each.length > 0,
);
// Which edits of a file are chosen, for one to four edits.
const CHOSEN = [1, 2, 3, 4].flatMap((count) =>
  Array.from({ length: 2 ** count }, (_, bits) =>
    Array.from({ length: count }, (__, at) => ((bits >> at) & 1) === 1),
  ),
);
const FILES_AT_ONCE = 8;

const taken = <T,>(items: readonly T[], at: number): T => {
  const item = items[at % items.length];

  if (item === undefined) {
    throw new Error('There is nothing to take from');
  }

  return item;
};

// Seven lines or more, so that no two edits share a hunk: one line over and over, or several in turn.
const gap = (at: number): readonly string[] =>
  Array.from({ length: 7 + (at % 6) }, (_, line) =>
    taken(
      LINES,
      at + line * Math.floor(at / 8) + line * line * Math.floor(at / 64),
    ),
  );

// Whether the lines above an edit are nothing but its first removed lines, or the last ones of the edit before, over and
// over. Then git may take a line away at the one edit or at the other, and nobody can tell which of them it belongs to.
const isUnclear = (
  before: readonly string[],
  above: readonly string[],
  removed: readonly string[],
): boolean =>
  [1, 2, 3].some(
    (count) =>
      (count <= removed.length &&
        above.every(
          (line, at) =>
            line === [...above, ...removed.slice(0, count)][at + count],
        )) ||
      (count <= before.length &&
        above.every(
          (line, at) => line === [...before.slice(-count), ...above][at],
        )),
  );

const gapBetween = (
  before: readonly string[],
  removed: readonly string[],
  at: number,
): readonly string[] =>
  isUnclear(before, gap(at), removed)
    ? gapBetween(before, removed, at + 1)
    : gap(at);

// Every sequence of up to three removed lines is there once, beside every way to choose the edits of a file.
const files = (): readonly File[] => {
  const all: File[] = [];
  let edited = 0;

  while (edited < REMOVED.length) {
    const at = all.length;
    const first = edited;
    const edits = taken(CHOSEN, at).map((isChosen, place): Edit => {
      const edit = first + place;
      const removed = taken(REMOVED, edit);

      return {
        above: gapBetween(
          place === 0 ? [] : taken(REMOVED, edit - 1),
          removed,
          edit,
        ),
        removed,
        added: taken(ADDED, edit),
        isChosen,
      };
    });

    edited += edits.length;
    all.push({
      path: `${at % FILES_AT_ONCE}/${taken(NAMES, at)}`,
      isExecutable: Math.floor(at / 4) % 2 === 1,
      end: Math.floor(at / 8) % 2 === 1 ? '\r\n' : '\n',
      endsInLine: Math.floor(at / 16) % 2 === 0,
      edits,
      below: gap(at + 3),
    });
  }

  return all;
};

const FILES = files();

const CHANGES: readonly Change[] = Array.from(
  { length: Math.ceil(FILES.length / FILES_AT_ONCE) },
  (_, at) => FILES.slice(at * FILES_AT_ONCE, (at + 1) * FILES_AT_ONCE),
);

const textOf = (
  { edits, below, end, endsInLine }: File,
  isMade: (edit: Edit) => boolean,
): string =>
  [
    ...edits.flatMap((edit) => [
      ...edit.above,
      ...(isMade(edit) ? edit.added : edit.removed),
    ]),
    ...below,
    'end',
  ].join(end) + (endsInLine ? end : '');

// Each path with its mode and text.
type Shown = Readonly<Record<string, string>>;

const shown = (isExecutable: boolean, text: string): string =>
  `${isExecutable ? 'executable' : 'plain'} ${JSON.stringify(text)}`;

const madeOf = (change: Change, isMade: (edit: Edit) => boolean): Shown =>
  Object.fromEntries(
    change.map((file) => [
      file.path,
      shown(file.isExecutable, textOf(file, isMade)),
    ]),
  );

const written = async (
  dir: string,
  change: Change,
  isMade: (edit: Edit) => boolean,
): Promise<void> => {
  for (const file of change) {
    const path = join(dir, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, textOf(file, isMade), {
      mode: file.isExecutable ? 0o755 : 0o644,
    });
  }
};

const foundIn = async (dir: string): Promise<Shown> => {
  const found: Record<string, string> = {};

  for (const each of await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = relative(dir, join(each.parentPath, each.name));

    if (each.isFile() && !path.startsWith('.git/')) {
      const { mode } = await stat(join(dir, path));
      found[path] = shown(
        (mode & 0o100) !== 0,
        await readFile(join(dir, path), 'utf8'),
      );
    }
  }

  return found;
};

const driver = noting<Change>(async (change, observe) => {
  const dir = await mkdtemp(join(tmpdir(), 'git-patches-'));

  try {
    await git(dir, ['init', '--quiet']);
    await written(dir, change, () => false);
    await git(dir, ['add', '--all']);
    await git(dir, ['commit', '--quiet', '--message', 'base']);
    await written(dir, change, () => true);

    const { diff } = new GitDiffReader().read(
      await git(dir, ['diff', '-M', '--unified=100000', '--binary', 'HEAD']),
    );
    const patched = async (hunks: readonly string[]): Promise<Shown> => {
      await git(dir, ['reset', '--quiet', '--hard', 'HEAD']);
      await git(
        dir,
        ['apply', '--whitespace=nowarn', '-'],
        addedUp(new GitPatchWriter().filesOf(diff), new Set(hunks)),
      );

      return foundIn(dir);
    };

    observe(
      'hunks',
      Object.fromEntries(
        diff.files.map((file) => [file.path, file.hunks.length]),
      ),
    );
    observe('all', await patched(diff.hunks.map(({ id }) => id)));
    observe(
      'some',
      await patched(
        diff.files.flatMap(({ path, hunks }) => {
          const edits = change.find((file) => file.path === path)?.edits ?? [];

          return hunks
            .filter((_, at) => edits[at]?.isChosen)
            .map(({ id }) => id);
        }),
      ),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

oracleProperty({
  id: 'change-review-git-patches',
  law: {
    statement:
      'Each edit of a file is a hunk of its own when seven lines or more stand between them. All hunks of a change, written back as a patch, give git the files of the change, and any part of them gives the files with just those edits, each in its own place. Modes, line ends and a missing last line end stay.',
    authority:
      "The test it replaces, 'gives the files of each part of any change' in git-round-trip.spec.ts, and patch.go of the runner, which puts the same parts together.",
    limits:
      'Edits of text files that stay where they are, up to eight files at once and four edits each, from eight kinds of lines. New, deleted, renamed and binary files, other modes and quoted paths are in git-round-trip.spec.ts, and so is an earlier edit that shifts a later one onto lines that look the same. Two edits with fewer lines between them are not here, nor are removed lines of which the whole gap between two edits is made: git may take them away at either edit.',
  },
  owns: [
    'src/contexts/change-review/infrastructure/change-stacks/git-diff.reader.ts#GitDiffReader.read',
    'src/contexts/change-review/infrastructure/change-stacks/git-patch.writer.ts#GitPatchWriter.filesOf',
    'src/contexts/change-review/domain/value-objects/diff.vo.ts#splitHunk',
  ],
  histories: CHANGES,
  label: (change) =>
    `the files from ${FILES.findIndex((each) => each === change[0]) + 1} on`,
  model: (change) => ({
    hunks: Object.fromEntries(
      change.map(({ path, edits }) => [path, edits.length]),
    ),
    all: madeOf(change, () => true),
    some: madeOf(change, ({ isChosen }) => isChosen),
  }),
  driver,
  check: (_change, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'hunks',
      'one hunk for each edit',
      seen(observations, 'hunks'),
      expected.hunks,
    ) ??
    differs(
      'all',
      'all hunks give the change',
      seen(observations, 'all'),
      expected.all,
    ) ??
    differs(
      'some',
      'some hunks give just their edits',
      seen(observations, 'some'),
      expected.some,
    ) ??
    pass,
  calibrations: [
    {
      name: 'git does not take the patch',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error: git apply: patch does not apply'),
    },
    {
      name: 'the hunks are not told apart',
      law: 'one hunk for each edit',
      history: { enumerated: 0 },
      corrupt: saying('hunks', {}),
    },
    {
      name: 'nothing is written back',
      law: 'all hunks give the change',
      history: { enumerated: 0 },
      corrupt: saying('all', {}),
    },
    {
      name: 'a part gives nothing',
      law: 'some hunks give just their edits',
      history: { enumerated: 0 },
      corrupt: saying('some', {}),
    },
  ],
});
