import { describe, expect, it } from 'vitest';

import { parse } from './source-index';
import { tableAccessIn, tableOwnershipViolations } from './table-ownership';
import { described } from './violation';

const PATH = 'contexts/memory/infrastructure/persistence/drizzle/fixture.ts';

const accessIn = (source: string): string[] =>
  tableAccessIn({
    path: PATH,
    tree: parse(PATH, source),
  }).map((violation) => violation.key.replace(`${PATH}: `, ''));

describe('table ownership', () => {
  it('accepts its own tables', () => {
    expect(
      accessIn(`import { memory } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
        db.execute(sql\`select id from memory\`);`),
    ).toEqual([]);
  });

  it('finds another context schema and table', () => {
    expect(
      accessIn(`import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
        db.execute(sql\`select id from task join "run" on true\`);`),
    ).toEqual([
      'imports the schema of work (contexts/work/infrastructure/persistence/drizzle/schemas/task.schema)',
      'names task of work in SQL',
      'names run of runs in SQL',
    ]);
  });

  it('reads and writes only the tables of its own context', () => {
    expect(described(tableOwnershipViolations())).toEqual([]);
  }, 60_000);
});
