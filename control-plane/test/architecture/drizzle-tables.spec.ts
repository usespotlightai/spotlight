import { describe, expect, it } from 'vitest';

import {
  SNAPSHOT_TABLE_NAMES,
  SNAPSHOT_VERSIONED_TABLES,
} from './drizzle-snapshot';
import { DRIZZLE_TABLES } from './drizzle-tables';
import { sourceFiles } from './source-index';

// The names a file takes from drizzle's columns, by import or re-export, also all of them at once.
const FROM_COLUMNS =
  /(?:import|export)\s+(?:type\s+)?(\{[^}]*\}|\*[^;'"]*)\s*from\s*['"]drizzle-orm\/pg-core['"]/g;

const takesDrizzlesJson = (text: string): boolean =>
  [...text.matchAll(FROM_COLUMNS)].some(
    ([, names]) => names.startsWith('*') || /\bjsonb?\b/.test(names),
  );

describe('drizzle table index', () => {
  it('finds every table of the latest migration snapshot', () => {
    expect(DRIZZLE_TABLES.map((table) => table.name).sort()).toEqual(
      SNAPSHOT_TABLE_NAMES,
    );
  });

  it.each([
    [true, "import { jsonb } from 'drizzle-orm/pg-core';"],
    [
      true,
      "import {\n  json as other,\n  text,\n} from 'drizzle-orm/pg-core';",
    ],
    [true, "import * as pg from 'drizzle-orm/pg-core';"],
    [true, "export { jsonb } from 'drizzle-orm/pg-core';"],
    [true, "export * from 'drizzle-orm/pg-core';"],
    [
      false,
      "import { text } from 'drizzle-orm/pg-core';\nimport { jsonb } from './columns';",
    ],
  ])('says %s of %j', (takes, text) => {
    expect(takesDrizzlesJson(text)).toBe(takes);
  });

  it('makes no JSON column with one of drizzle, which sends characters Postgres refuses', () => {
    expect(
      sourceFiles()
        .filter((file) => takesDrizzlesJson(file.tree.text))
        .map((file) => file.path),
    ).toEqual([]);
  });

  it('finds every version column of the latest migration snapshot', () => {
    expect(
      DRIZZLE_TABLES.filter((table) => table.versioned)
        .map((table) => table.name)
        .sort(),
    ).toEqual([...SNAPSHOT_VERSIONED_TABLES].sort());
  });
});
