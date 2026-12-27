import type { Diff } from '@change-review/domain/value-objects/diff.vo';
import type { HunkId } from '@change-review/domain/value-objects/stack-ids';

export const PATCH_WRITER = Symbol('PATCH_WRITER');

interface PatchHunk {
  readonly id: HunkId;
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newLines: number;
  /** Its lines without its header, or nothing where the header of its file says it all. */
  readonly lines: string;
}

/** One file of a change, in the parts from which a patch with any of its hunks is put together. */
export interface PatchFile {
  /** All that comes before the hunks. It is the whole patch of a binary file, a rename or a mode. */
  readonly header: string;
  readonly hunks: readonly PatchHunk[];
}

export interface PatchWriterPort {
  filesOf(diff: Diff): PatchFile[];
}
