import { describe, expect, it } from 'vitest';

import messages from '@/locales/en';

const SOURCES = import.meta.glob<string>(
  ['../../**/*.{ts,tsx}', '!../../**/*.{test,stories}.{ts,tsx}'],
  { query: '?raw', import: 'default', eager: true },
);

const PLURAL = /_(?:zero|one|two|few|many|other)$/;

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
});
