import type {
  DiffReaderPort,
  DiffSource,
  ReadDiff,
} from '@change-review/application/ports/diff-reader.port';
import { InvalidDiffError } from '@change-review/domain/exceptions/invalid-diff.error';
import {
  Diff,
  type DiffFileStatus,
  type FileModes,
  HUNK_HEADER,
  PLAIN_FILE_MODE,
  patchRowsOf,
  splitHunk,
  type UnnamedFile,
} from '@change-review/domain/value-objects/diff.vo';
import type { SourceSide } from '@change-review/domain/value-objects/symbol-index.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface OpenFile {
  path: string | null;
  oldPath: string | null;
  newPath: string | null;
  headerPath: string | null;
  oldMode: string | null;
  newMode: string | null;
  added: boolean;
  deleted: boolean;
  renamed: boolean;
  binary: boolean;
  indexLine: string;
  binaryPatch: string[] | null;
  hunks: { header: string; lines: string[] }[];
}

const MODE_LENGTH = 6;

const INDEX_WITH_MODE = /^index [0-9a-f]+\.\.[0-9a-f]+ \d{6}$/;

const ESCAPED: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
};

const unquoted = (raw: string): string => {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) {
    return raw;
  }

  const parts = raw
    .slice(1, -1)
    .split(/(\\[0-3][0-7]{2}|\\.)/)
    .map((part) => {
      if (!part.startsWith('\\')) {
        return Buffer.from(part);
      }

      const escape = part.slice(1);

      return escape.length === 3
        ? Buffer.from([Number.parseInt(escape, 8)])
        : Buffer.from(
            escape in ESCAPED ? [ESCAPED[escape] ?? 0] : Buffer.from(escape),
          );
    });

  return Buffer.concat(parts).toString('utf8');
};

const sided = (raw: string): string | null => {
  const path = unquoted(raw.split('\t', 1)[0]);

  if (path === '/dev/null') {
    return null;
  }

  return path.replace(/^[ab]\//, '');
};

// Only a rename has two different paths here, and it names both on lines of their own.
const headerPath = (line: string): string | null => {
  const rest = line.slice('diff --git '.length);
  const half = (rest.length - 1) / 2;
  const [before, after] = [
    sided(rest.slice(0, half)),
    sided(rest.slice(half + 1)),
  ];

  return Number.isInteger(half) && before === after ? after : null;
};

const sourcesOf = (
  file: OpenFile,
  before: string | null,
  after: string | null,
): DiffSource[] => {
  if (file.binary) {
    return [];
  }

  const sides: [SourceSide, string | null, Map<number, string>][] = [
    ['before', before, new Map()],
    ['after', after, new Map()],
  ];

  for (const hunk of file.hunks) {
    for (const row of patchRowsOf(hunk.header, hunk.lines)) {
      const text = (row.lines[0]?.slice(1) ?? '').replace(/\r$/, '');

      if (row.sign !== '+') {
        sides[0][2].set(row.old + 1, text);
      }
      if (row.sign !== '-') {
        sides[1][2].set(row.new + 1, text);
      }
    }
  }

  return sides.flatMap(([side, path, lines]) => {
    if (!nonEmpty(path) || lines.size === 0) {
      return [];
    }

    const length = Math.max(...lines.keys());

    return [
      {
        path,
        side,
        text: Array.from({ length }, (_, at) => lines.get(at + 1) ?? '').join(
          '\n',
        ),
      },
    ];
  });
};

const opened = (line: string): OpenFile => ({
  path: null,
  oldPath: null,
  newPath: null,
  headerPath: headerPath(line),
  oldMode: null,
  newMode: null,
  added: false,
  deleted: false,
  renamed: false,
  binary: false,
  indexLine: '',
  binaryPatch: null,
  hunks: [],
});

const filesIn = (text: string): OpenFile[] => {
  const files: OpenFile[] = [];
  let current: OpenFile | null = null;

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = opened(line);
      files.push(current);
      continue;
    }

    if (!current) {
      continue;
    }

    if (current.binaryPatch) {
      current.binaryPatch.push(line);
      continue;
    }

    if (line === 'GIT binary patch') {
      current.binary = true;
      current.binaryPatch = [current.indexLine, line];
      continue;
    }

    const hunk = itemAt(current.hunks, current.hunks.length - 1);

    if (hunk && /^[ +\-\\]/.test(line)) {
      hunk.lines.push(line);
      continue;
    }

    if (HUNK_HEADER.test(line)) {
      current.hunks.push({ header: line, lines: [] });
    } else if (line.startsWith('--- ')) {
      current.oldPath = sided(line.slice(4));
    } else if (line.startsWith('+++ ')) {
      current.newPath = sided(line.slice(4));
    } else if (line.startsWith('new file mode ')) {
      current.added = true;
      current.newMode = line.slice('new file mode '.length);
    } else if (line.startsWith('deleted file mode ')) {
      current.deleted = true;
      current.oldMode = line.slice('deleted file mode '.length);
    } else if (line.startsWith('old mode ')) {
      current.oldMode = line.slice('old mode '.length);
    } else if (line.startsWith('new mode ')) {
      current.newMode = line.slice('new mode '.length);
    } else if (line.startsWith('index ')) {
      current.indexLine = line;

      if (INDEX_WITH_MODE.test(line)) {
        current.oldMode = line.slice(-MODE_LENGTH);
        current.newMode = current.oldMode;
      }
    } else if (line.startsWith('rename from ')) {
      current.renamed = true;
      current.oldPath = unquoted(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      current.renamed = true;
      current.newPath = unquoted(line.slice('rename to '.length));
    } else if (line.startsWith('Binary files ')) {
      current.binary = true;
    }
  }

  return files;
};

const modesOf = ({ oldMode, newMode }: OpenFile): FileModes | null =>
  [oldMode, newMode].every(
    (mode) => (mode ?? PLAIN_FILE_MODE) === PLAIN_FILE_MODE,
  )
    ? null
    : { before: oldMode, after: newMode };

export class GitDiffReader implements DiffReaderPort {
  read(text: string): ReadDiff {
    const files = filesIn(Diff.readable(text));

    if (files.length === 0) {
      throw new InvalidDiffError(
        'has no changes. Please pass the output of git diff',
      );
    }

    const sources: DiffSource[] = [];

    const parsed = files.map((file): UnnamedFile => {
      const oldPath = file.oldPath ?? file.headerPath;
      const newPath = file.newPath ?? file.headerPath;
      const path = file.deleted ? oldPath : (newPath ?? oldPath);

      if (!nonEmpty(path)) {
        throw new InvalidDiffError('has a file without a path');
      }

      const status: DiffFileStatus = file.added
        ? 'added'
        : file.deleted
          ? 'deleted'
          : file.renamed
            ? 'renamed'
            : 'modified';

      const modes = modesOf(file);
      const cuts = file.hunks.flatMap((hunk) =>
        splitHunk(hunk.header, hunk.lines),
      );
      const hunks =
        cuts.length > 0
          ? cuts
          : [{ oldStart: 0, oldLines: 0, newStart: 0, newLines: 0, patch: '' }];

      sources.push(
        ...sourcesOf(
          file,
          status === 'added' ? null : oldPath,
          status === 'deleted' ? null : path,
        ),
      );

      return {
        path,
        previousPath: status === 'renamed' ? oldPath : null,
        status,
        binary: file.binary,
        ...(modes && { modes }),
        ...(file.binaryPatch && {
          binaryPatch: `${file.binaryPatch.join('\n').trimEnd()}\n`,
        }),
        hunks,
      };
    });

    return { diff: Diff.from(parsed), sources };
  }
}
