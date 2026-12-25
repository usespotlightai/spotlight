import { describe, expect, it } from 'vitest';

import messages from '@/locales/en';

const SOURCES = import.meta.glob<string>(
  ['../../**/*.{ts,tsx}', '!../../**/*.{test,stories}.{ts,tsx}'],
  { query: '?raw', import: 'default', eager: true },
);

const PLURAL = /_(?:zero|one|two|few|many|other)$/;

// A name that stops in the middle of its sentence, such as theHostsOfThe.
const CUT_OFF = /(?:The|An?|Of|And|Or|That|This|Is|Are|Its?)$/;

const wordsOf = (name: string): number => name.split(/(?=[A-Z])/).length;

const pathsOf = (tree: object, parents: readonly string[] = []): string[] =>
  Object.entries(tree).flatMap(([key, value]: [string, unknown]) =>
    typeof value === 'object' && value !== null
      ? pathsOf(value, [...parents, key])
      : [[...parents, key].join('.')],
  );

describe('the English messages', () => {
  it('has no message that the app does not use', () => {
    const used = new Set(
      Object.values(SOURCES).flatMap((source) =>
        [...source.matchAll(/['"]([a-zA-Z]+(?:\.\w+)+)['"]/g)].map(
          ([, key]) => key,
        ),
      ),
    );

    expect(
      pathsOf(messages).filter((path) => !used.has(path.replace(PLURAL, ''))),
    ).toEqual([]);
  });

  it('has both forms of each plural', () => {
    const paths = new Set(pathsOf(messages));

    expect(
      [...paths].filter(
        (path) =>
          PLURAL.test(path) &&
          !['_one', '_other'].every((form) =>
            paths.has(path.replace(PLURAL, form)),
          ),
      ),
    ).toEqual([]);
  });

  it('has short keys that do not stop in the middle of a sentence', () => {
    const names = pathsOf(messages).map((path) => ({
      path,
      name: path.replace(PLURAL, '').split('.').at(-1) ?? '',
    }));

    expect(
      names
        .filter(({ name }) => wordsOf(name) > 4 || CUT_OFF.test(name))
        .map(({ path }) => path),
    ).toEqual([]);
  });
});
