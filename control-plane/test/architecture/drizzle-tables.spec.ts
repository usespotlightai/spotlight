import { describe, expect, it } from 'vitest';

import {
  SNAPSHOT_TABLE_NAMES,
  SNAPSHOT_VERSIONED_TABLES,
} from './drizzle-snapshot';
import { DRIZZLE_TABLES } from './drizzle-tables';
import { sourceFiles } from './source-index';

describe('drizzle table index', () => {
  it('finds every table of the latest migration snapshot', () => {
    expect(DRIZZLE_TABLES.map((table) => table.name).sort()).toEqual(
      SNAPSHOT_TABLE_NAMES,
    );
  });

  it('makes no jsonb column with the one of drizzle, which sends characters Postgres refuses', () => {
    expect(
      sourceFiles()
        .filter((file) =>
          /import \{[^}]*\bjsonb\b[^}]*\} from 'drizzle-orm\/pg-core'/.test(
            file.tree.text,
          ),
        )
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
