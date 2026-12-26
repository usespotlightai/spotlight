import type { PatchWriterPort } from '@change-review/application/ports/patch-writer.port';
import {
  type Diff,
  type DiffFile,
  type DiffHunk,
  HUNK_HEADER,
  PLAIN_FILE_MODE,
} from '@change-review/domain/value-objects/diff.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

// Git reads a path as it stands unless it has one of these.
const NEEDS_QUOTES = /["\\\p{Cc}]/u;

const quoted = (path: string): string =>
  NEEDS_QUOTES.test(path)
    ? `"${path.replace(/["\\\p{Cc}]/gu, (char) =>
        char === '"' || char === '\\'
          ? `\\${char}`
          : [...Buffer.from(char)]
              .map((byte) => `\\${byte.toString(8).padStart(3, '0')}`)
              .join(''),
      )}"`
    : path;

const modeLines = ({ status, modes }: DiffFile): string[] => {
  const before = modes?.before ?? PLAIN_FILE_MODE;
  const after = modes?.after ?? PLAIN_FILE_MODE;

  if (status === 'added') {
    return [`new file mode ${after}`];
  }
  if (status === 'deleted') {
    return [`deleted file mode ${before}`];
  }

  return before === after ? [] : [`old mode ${before}`, `new mode ${after}`];
};

const headerOf = (file: DiffFile, withHunks: boolean): string[] => {
  const before = file.previousPath ?? file.path;
  const lines = [
    `diff --git ${quoted(`a/${before}`)} ${quoted(`b/${file.path}`)}`,
    ...modeLines(file),
  ];

  if (file.status === 'renamed') {
    if (!withHunks && !file.binary) {
      lines.push('similarity index 100%');
    }
    lines.push(
      `rename from ${quoted(before)}`,
      `rename to ${quoted(file.path)}`,
    );
  }

  if (withHunks) {
    lines.push(
      file.status === 'added'
        ? '--- /dev/null'
        : `--- ${quoted(`a/${before}`)}`,
      file.status === 'deleted'
        ? '+++ /dev/null'
        : `+++ ${quoted(`b/${file.path}`)}`,
    );
  }

  return lines;
};

// Git looks for a hunk first where its header puts it in the new file, so a hunk whose earlier ones are left out
// would land on a later line that reads the same.
const placed = (hunks: readonly DiffHunk[]): string[] => {
  let grown = 0;

  return hunks.map((hunk) => {
    const oldBefore = hunk.oldLines > 0 ? hunk.oldStart - 1 : hunk.oldStart;
    const newStart = oldBefore + grown + (hunk.newLines > 0 ? 1 : 0);
    grown += hunk.newLines - hunk.oldLines;

    return newStart === hunk.newStart
      ? hunk.patch
      : hunk.patch.replace(
          HUNK_HEADER,
          `@@ -${hunk.oldStart},${hunk.oldLines} +${newStart},${hunk.newLines} @@`,
        );
  });
};

export class GitPatchWriter implements PatchWriterPort {
  patchOf(diff: Diff, hunks: ReadonlySet<string>): string {
    return diff.files
      .filter((file) => !file.binary || nonEmpty(file.binaryPatch))
      .flatMap((file) => {
        const chosen = file.hunks.filter((hunk) => hunks.has(hunk.id));

        if (chosen.length === 0) {
          return [];
        }

        if (nonEmpty(file.binaryPatch)) {
          return [[...headerOf(file, false), file.binaryPatch].join('\n')];
        }

        const patches = placed(chosen.filter((hunk) => hunk.patch !== ''));

        return [[...headerOf(file, patches.length > 0), ...patches].join('\n')];
      })
      .map((each) => `${each}\n`)
      .join('');
  }
}
