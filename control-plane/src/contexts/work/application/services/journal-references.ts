import type { JournalStep } from '@runs/application/contracts/run-journal.contract';
import type { FilesUnder } from '@work/application/ports/work-run-lookup.port';

const escaped = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PATH = /[^\n"'`&|;<>]*/y;

const pathEndFrom = (text: string, from: number): number => {
  PATH.lastIndex = from;
  PATH.test(text);

  return PATH.lastIndex;
};

export const referencesUnder = (
  steps: readonly JournalStep[],
  under: FilesUnder,
): string[] => {
  const folder = `${under.folder}/`;
  const file = new RegExp(
    `(?:[^\\n"'\`&|;<>]*?/)?[\\w.-]+?${escaped(under.extension)}(?![\\w/-])`,
    'y',
  );
  const found = new Set<string>();

  for (const step of steps) {
    if (step.kind !== 'tool') {
      continue;
    }

    const touched = [
      step.text,
      step.input ?? '',
      ...step.locations.map((each) => each.path),
    ];

    for (const text of touched) {
      let at = text.indexOf(folder);

      while (at !== -1) {
        file.lastIndex = at + folder.length;

        const end = file.test(text)
          ? file.lastIndex
          : // Where no file follows, none follows a later mention of the folder in the same path either.
            pathEndFrom(text, at + folder.length);

        if (file.lastIndex > 0) {
          found.add(text.slice(at, end));
        }

        at = text.indexOf(folder, end);
      }
    }
  }

  return [...found];
};
