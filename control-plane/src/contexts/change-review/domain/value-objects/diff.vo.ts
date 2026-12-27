import { DiffTooLargeError } from '@change-review/domain/exceptions/diff-too-large.error';
import { InvalidDiffError } from '@change-review/domain/exceptions/invalid-diff.error';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const MAX_HUNKS = 2_000;

export const MAX_DIFF_MIB = 6;

const CONTEXT_LINES = 3;

export type DiffFileStatus = 'added' | 'deleted' | 'modified' | 'renamed';

export const PLAIN_FILE_MODE = '100644';

export interface FileModes {
  readonly before: string | null;
  readonly after: string | null;
}

export interface DiffHunk {
  readonly id: HunkId;
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly patch: string;
  readonly redacted?: true;
}

export interface DiffFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: DiffFileStatus;
  readonly binary: boolean;
  /** Left out for a plain file whose mode stays as it is. */
  readonly modes?: FileModes;
  /** Git's binary patch, which only a check reads. Left out where the runner could not send it. */
  readonly binaryPatch?: string;
  readonly hunks: readonly DiffHunk[];
}

/** Whether a check has all of the file: the runner leaves out binary content that it cannot send. */
export const contentKept = (
  binary: boolean,
  hasBinaryPatch: boolean,
): boolean => !binary || hasBinaryPatch;

export const hasContent = (
  file: Pick<DiffFile, 'binary' | 'binaryPatch'>,
): boolean => contentKept(file.binary, nonEmpty(file.binaryPatch));

export interface UnnamedHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly patch: string;
}

export interface UnnamedFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: DiffFileStatus;
  readonly binary: boolean;
  readonly modes?: FileModes;
  readonly binaryPatch?: string;
  readonly hunks: readonly UnnamedHunk[];
}

export interface PatchRow {
  readonly sign: ' ' | '+' | '-';
  readonly lines: readonly string[];
  readonly old: number;
  readonly new: number;
}

export const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export const patchRowsOf = (
  header: string,
  lines: readonly string[],
): PatchRow[] => {
  const counts = HUNK_HEADER.exec(header) ?? [];
  const [oldStart, oldCount, newStart, newCount] = [1, 2, 3, 4].map((group) =>
    itemAt(counts, group),
  );
  let old = Number(oldStart ?? 0) - (Number(oldCount ?? 1) > 0 ? 1 : 0);
  let added = Number(newStart ?? 0) - (Number(newCount ?? 1) > 0 ? 1 : 0);
  const rows: {
    sign: PatchRow['sign'];
    lines: string[];
    old: number;
    new: number;
  }[] = [];

  for (const line of lines) {
    const last = itemAt(rows, rows.length - 1);

    if (line.startsWith('\\')) {
      last?.lines.push(line);
      continue;
    }

    const sign = line[0] === '+' || line[0] === '-' ? line[0] : ' ';

    rows.push({ sign, lines: [line], old, new: added });

    if (sign !== '+') {
      old += 1;
    }
    if (sign !== '-') {
      added += 1;
    }
  }

  return rows;
};

export const tallyOf = (
  files: readonly DiffFile[],
): { added: number; removed: number } => {
  let added = 0;
  let removed = 0;

  for (const file of files) {
    for (const hunk of file.hunks) {
      const [header = '', ...lines] = hunk.patch.split('\n');

      for (const row of header ? patchRowsOf(header, lines) : []) {
        if (row.sign === '+') {
          added += 1;
        } else if (row.sign === '-') {
          removed += 1;
        }
      }
    }
  }

  return { added, removed };
};

export const changedLinesOf = (
  hunk: DiffHunk,
): { added: number[]; removed: number[] } => {
  const [header = '', ...lines] = hunk.patch.split('\n');
  const rows = header ? patchRowsOf(header, lines) : [];

  return {
    added: rows.flatMap((row) => (row.sign === '+' ? [row.new + 1] : [])),
    removed: rows.flatMap((row) => (row.sign === '-' ? [row.old + 1] : [])),
  };
};

const sameHunk = (a: DiffHunk, b: DiffHunk): boolean =>
  a.id === b.id &&
  a.oldStart === b.oldStart &&
  a.oldLines === b.oldLines &&
  a.newStart === b.newStart &&
  a.newLines === b.newLines &&
  a.patch === b.patch;

const sameModes = (a: DiffFile, b: DiffFile): boolean =>
  a.modes?.before === b.modes?.before && a.modes?.after === b.modes?.after;

const sameFile = (a: DiffFile, b: DiffFile): boolean =>
  a.path === b.path &&
  a.previousPath === b.previousPath &&
  a.status === b.status &&
  a.binary === b.binary &&
  sameModes(a, b) &&
  a.binaryPatch === b.binaryPatch &&
  a.hunks.length === b.hunks.length &&
  a.hunks.every((hunk, at) => {
    const other = itemAt(b.hunks, at);
    return other !== undefined && sameHunk(hunk, other);
  });

export const splitHunk = (
  header: string,
  lines: readonly string[],
): UnnamedHunk[] => {
  const rows = patchRowsOf(header, lines);
  const changed = rows.flatMap((row, at) => (row.sign === ' ' ? [] : [at]));

  if (changed.length === 0) {
    return [];
  }

  const groups: [number, number][] = [];

  for (const at of changed) {
    const open = itemAt(groups, groups.length - 1);

    if (open && at - open[1] - 1 <= 2 * CONTEXT_LINES) {
      open[1] = at;
    } else {
      groups.push([at, at]);
    }
  }

  const trailer = header.replace(HUNK_HEADER, '');

  return groups.map(([first, last], place) => {
    const from = Math.max(0, first - CONTEXT_LINES);
    const to = Math.min(rows.length - 1, last + CONTEXT_LINES);
    const slice = rows.slice(from, to + 1);
    const oldLines = slice.filter((row) => row.sign !== '+').length;
    const newLines = slice.filter((row) => row.sign !== '-').length;
    const start = firstOf(slice) ?? firstOf(rows);
    const oldStart = (start?.old ?? 0) + (oldLines > 0 ? 1 : 0);
    const newStart = (start?.new ?? 0) + (newLines > 0 ? 1 : 0);
    const whole = from === 0 && to === rows.length - 1;
    const written = whole
      ? header
      : `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@${place === 0 ? trailer : ''}`;

    return {
      oldStart,
      oldLines,
      newStart,
      newLines,
      patch: [written, ...slice.flatMap((row) => row.lines)].join('\n'),
    };
  });
};

const holdsOne = (text: string, standIns: readonly string[]): boolean =>
  standIns.some((standIn) => text.includes(standIn));

const redactedIn = (
  file: DiffFile,
  hunk: DiffHunk,
  standIns: readonly string[],
): boolean =>
  [file.path, file.previousPath ?? '', ...hunk.patch.split('\n').slice(1)].some(
    (text) => holdsOne(text, standIns),
  );

export class Diff {
  readonly #filesByHunk: ReadonlyMap<string, DiffFile>;

  private constructor(readonly files: readonly DiffFile[]) {
    const indexed = new Map<string, DiffFile>();

    for (const file of files) {
      for (const hunk of file.hunks) {
        if (!indexed.has(hunk.id)) {
          indexed.set(hunk.id, file);
        }
      }
    }
    this.#filesByHunk = indexed;
  }

  static readable(text: string): string {
    if (text.length > MAX_DIFF_MIB * 1024 * 1024) {
      throw new DiffTooLargeError(`${MAX_DIFF_MIB} MiB`);
    }

    return text;
  }

  static unread(): Diff {
    return new Diff([]);
  }

  static from(files: readonly UnnamedFile[]): Diff {
    let counted = 0;

    return Diff.of(
      files.map((file) => ({
        ...file,
        hunks: file.hunks.map((hunk) => {
          counted += 1;

          return { ...hunk, id: HunkId.at(counted) };
        }),
      })),
    );
  }

  static of(files: readonly DiffFile[]): Diff {
    if (files.length === 0) {
      throw new InvalidDiffError('has no changes');
    }

    const ids = new Set<string>();

    for (const file of files) {
      if (!file.path.trim()) {
        throw new InvalidDiffError('has a file without a path');
      }
      if (file.hunks.length === 0) {
        throw new InvalidDiffError(`has no hunks for ${file.path}`);
      }
      for (const hunk of file.hunks) {
        if (ids.has(hunk.id)) {
          throw new InvalidDiffError(`lists ${hunk.id} twice`);
        }
        ids.add(hunk.id);
      }
    }

    if (ids.size > MAX_HUNKS) {
      throw new DiffTooLargeError(`${MAX_HUNKS} hunks`);
    }

    return new Diff(files);
  }

  get isUnread(): boolean {
    return this.files.length === 0;
  }

  redactedWith(names: readonly string[]): Diff {
    const standIns = names.filter((name) => name !== '');

    return standIns.length === 0
      ? this
      : new Diff(
          this.files.map((file) => ({
            ...file,
            hunks: file.hunks.map((hunk) =>
              redactedIn(file, hunk, standIns)
                ? { ...hunk, redacted: true }
                : hunk,
            ),
          })),
        );
  }

  get redacted(): boolean {
    return this.hunks.some((hunk) => hunk.redacted === true);
  }

  get hunks(): readonly DiffHunk[] {
    return this.files.flatMap((file) => file.hunks);
  }

  fileOf(hunkId: HunkId): DiffFile | null {
    return this.#filesByHunk.get(hunkId) ?? null;
  }

  pathsOf(hunkIds: readonly HunkId[]): Set<string> {
    return new Set(hunkIds.flatMap((id) => this.fileOf(id)?.path ?? []));
  }

  equals(other: Diff): boolean {
    return (
      this.files.length === other.files.length &&
      this.files.every((file, at) => {
        const theirs = itemAt(other.files, at);
        return theirs !== undefined && sameFile(file, theirs);
      })
    );
  }
}
