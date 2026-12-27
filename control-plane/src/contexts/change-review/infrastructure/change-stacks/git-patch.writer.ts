import type {
  PatchFile,
  PatchWriterPort,
} from '@change-review/application/ports/patch-writer.port';
import {
  type Diff,
  type DiffFile,
  hasContent,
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

export class GitPatchWriter implements PatchWriterPort {
  filesOf(diff: Diff): PatchFile[] {
    return diff.files.filter(hasContent).map((file) => {
      const withHunks = file.hunks.some((hunk) => hunk.patch !== '');

      return {
        header: [
          ...headerOf(file, withHunks),
          ...(nonEmpty(file.binaryPatch) ? [file.binaryPatch] : []),
        ]
          .map((line) => `${line}\n`)
          .join(''),
        hunks: file.hunks.map((hunk) => ({
          id: hunk.id,
          oldStart: hunk.oldStart,
          oldLines: hunk.oldLines,
          newLines: hunk.newLines,
          lines: hunk.patch.slice(hunk.patch.indexOf('\n') + 1),
        })),
      };
    });
  }
}
