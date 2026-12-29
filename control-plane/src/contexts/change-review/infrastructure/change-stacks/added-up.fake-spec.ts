import type { PatchFile } from '@change-review/application/ports/patch-writer.port';

/** Puts a patch together from its parts, as patch.go of the runner does. Both are held to stack-change.json. */
export const addedUp = (
  files: readonly PatchFile[],
  chosen: ReadonlySet<string>,
): string =>
  files
    .map(({ header, hunks }) => {
      const own = hunks.filter(({ id }) => chosen.has(id));
      let grown = 0;

      const patches = own
        .filter(({ lines }) => lines !== '')
        .map(({ oldStart, oldLines, newLines, lines }) => {
          const newStart =
            oldStart - (oldLines > 0 ? 1 : 0) + grown + (newLines > 0 ? 1 : 0);
          grown += newLines - oldLines;

          return `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@\n${lines}\n`;
        });

      return own.length > 0 ? header + patches.join('') : '';
    })
    .join('');
