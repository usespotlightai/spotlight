import {
  type Diff,
  type FileModes,
  hasContent,
} from '@change-review/domain/value-objects/diff.vo';

const SUBMODULE_MODE = '160000';

/** The files of a change that its check runs without. */
export interface UncheckedFiles {
  readonly contents: readonly string[];
  readonly submodules: readonly string[];
}

export interface CheckedFile {
  readonly path: string;
  readonly modes?: FileModes;
  readonly hasContent: boolean;
}

export const uncheckedFilesOf = (
  files: readonly CheckedFile[],
): UncheckedFiles => ({
  contents: files.filter((file) => !file.hasContent).map(({ path }) => path),
  submodules: files
    .filter(({ modes }) =>
      [modes?.before, modes?.after].includes(SUBMODULE_MODE),
    )
    .map(({ path }) => path),
});

export const uncheckedFilesIn = (diff: Diff): UncheckedFiles =>
  uncheckedFilesOf(
    diff.files.map((file) => ({ ...file, hasContent: hasContent(file) })),
  );
