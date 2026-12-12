import type { NamedMemoryFile } from '@memory/domain/aggregates/memory-set.aggregate';

const MARKDOWN = '.md';

/**
 * Whether a memory set's source folder holds exactly its files: one `<name>.md` regular file per memory, byte for
 * byte, and nothing else right inside it. Only then may Spotlight propose memories there, since a pull request
 * rewrites the folder from the set. The folder maps each file right inside it by its file name to its text, or to
 * null when it is not a regular file; null for the whole folder when the repository cannot be read.
 */
export const matchesSourceFolder = (
  folder: ReadonlyMap<string, string | null> | null,
  files: readonly NamedMemoryFile[],
): boolean => {
  if (folder === null || folder.size !== files.length) {
    return false;
  }

  return files.every(
    (each) => folder.get(`${each.name.value}${MARKDOWN}`) === each.file.content,
  );
};
