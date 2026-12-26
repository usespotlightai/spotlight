// The tables of the lines, in memory, for the repository and the readers that write and read them.
import {
  line,
  lineReaction,
  lineRepository,
  station,
  stationRoute,
  stationSkill,
  stationTool,
} from '@lines/infrastructure/persistence/drizzle/schemas/line.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  type Column,
  getTableColumns,
  getTableName,
  is,
  SQL,
} from 'drizzle-orm';
import { PgDialect, type PgTable } from 'drizzle-orm/pg-core';

type Row = Readonly<Record<string, unknown>>;

// What goes with a row that is deleted, as the foreign keys say: the table, and its column that names the row.
const GOES_WITH = new Map<PgTable, readonly (readonly [PgTable, string])[]>([
  [
    line,
    [
      [station, 'lineId'],
      [lineReaction, 'lineId'],
      [lineRepository, 'lineId'],
    ],
  ],
  [
    station,
    [
      [stationRoute, 'stationId'],
      [stationRoute, 'toStationId'],
      [stationTool, 'stationId'],
      [stationSkill, 'stationId'],
      [lineReaction, 'fromStationId'],
      [lineReaction, 'toStationId'],
    ],
  ],
]);

const DIALECT = new PgDialect();

const TERM = /^"(\w+)"\."(\w+)" (?:=|in) \(?\$\d+(?:, \$\d+)*\)?$/;

const propertyOf = (table: PgTable, name: string): string => {
  const found = Object.entries(getTableColumns(table)).find(
    ([, column]) => column.name === name,
  );

  if (!found) {
    throw new Error(`${getTableName(table)} has no column ${name}`);
  }

  return found[0];
};

// A query answers once it is awaited, with what all its parts say by then.
class Query extends Promise<readonly Row[]> {
  // What follows an answer is no query.
  static get [Symbol.species]() {
    return Promise;
  }

  #where: SQL | undefined;
  #by: readonly Column[] = [];
  #work: ((query: Query) => readonly Row[]) | null = null;

  static of(work: (query: Query) => readonly Row[]): Query {
    const query: Query = new Query((resolve, reject) => {
      queueMicrotask(() => {
        try {
          resolve(query.answer());
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });

    query.#work = work;

    return query;
  }

  answer(): readonly Row[] {
    return this.#work?.(this) ?? [];
  }

  where(condition: SQL | undefined): this {
    this.#where = condition;
    return this;
  }

  orderBy(...columns: readonly Column[]): this {
    this.#by = columns;
    return this;
  }

  limit(): this {
    return this;
  }

  returning(): this {
    return this;
  }

  // Only the conditions the lines are asked by: columns that equal a value, or are among some or among what a query finds.
  matching(table: PgTable): (row: Row) => boolean {
    if (!this.#where) {
      return () => true;
    }

    const { sql, params } = DIALECT.sqlToQuery(this.#where);
    let used = 0;
    const terms = sql
      .replace(/^\((".* and .*)\)$/, '$1')
      .split(' and ')
      .map((text) => {
        const [, of, column = ''] = TERM.exec(text) ?? [];

        if (of !== getTableName(table)) {
          throw new Error(`The tables in memory cannot ask ${sql}`);
        }

        const until = used + text.split('$').length - 1;
        const values = params
          .slice(used, until)
          .flatMap((each) =>
            each instanceof Query
              ? each.answer().flatMap((row) => Object.values(row))
              : [each],
          );

        used = until;

        return { property: propertyOf(table, column), values };
      });

    return (row) =>
      terms.every(({ property, values }) => values.includes(row[property]));
  }

  // A table keeps no order of its own, so rows that are asked for in none come last first.
  ordered(table: PgTable, rows: readonly Row[]): readonly Row[] {
    const by = this.#by.map(({ name }) => propertyOf(table, name));

    return [...rows].reverse().sort((one, other) => {
      for (const property of by) {
        const [a, b] = [one[property], other[property]];

        if (a !== b) {
          return Number(a) < Number(b) || String(a) < String(b) ? -1 : 1;
        }
      }

      return 0;
    });
  }
}

// Json is kept as text, and what a row leaves out, or gives as undefined, is the default of its column.
const stored = (table: PgTable, given: Row): Row =>
  Object.fromEntries(
    Object.entries(getTableColumns(table)).map(([property, column]) => {
      const byDefault = is(column.default, SQL) ? null : column.default;
      const value = given[property] === undefined ? byDefault : given[property];

      return [
        property,
        value === undefined ? null : JSON.parse(JSON.stringify(value)),
      ];
    }),
  );

// An update leaves a column alone that is given as undefined, as Drizzle does.
const changedIn = (given: Row): Row =>
  Object.fromEntries(
    Object.entries(given).filter(([, value]) => value !== undefined),
  );

export class LineTablesInMemory {
  readonly #rows = new Map<PgTable, readonly Row[]>();
  readonly context = new DrizzleContext(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only what the lines ask of a database
    this.database() as unknown as DrizzleDatabase,
  );

  // The lines that were made before new lines filed their maintenance by themselves.
  ageLines(): void {
    this.#rows.set(
      line,
      this.of(line).map((row) => ({ ...row, maintenanceFileDefault: 'ask' })),
    );
  }

  private of(table: PgTable): readonly Row[] {
    return this.#rows.get(table) ?? [];
  }

  private remove(table: PgTable, gone: readonly Row[]): readonly Row[] {
    this.#rows.set(
      table,
      this.of(table).filter((row) => !gone.includes(row)),
    );

    for (const [other, property] of GOES_WITH.get(table) ?? []) {
      this.remove(
        other,
        this.of(other).filter((row) =>
          gone.some(({ id }) => id === row[property]),
        ),
      );
    }

    return gone;
  }

  private database() {
    const database = {
      transaction: <T>(work: (tx: unknown) => Promise<T>): Promise<T> =>
        work(database),
      select: (columns?: Readonly<Record<string, Column>>) => ({
        from: (table: PgTable) =>
          Query.of((query) => {
            const rows = query.ordered(
              table,
              this.of(table).filter(query.matching(table)),
            );

            return columns
              ? rows.map((row) =>
                  Object.fromEntries(
                    Object.entries(columns).map(([as, { name }]) => [
                      as,
                      row[propertyOf(table, name)],
                    ]),
                  ),
                )
              : rows;
          }),
      }),
      insert: (table: PgTable) => ({
        values: (given: Row | readonly Row[]) =>
          Query.of(() => {
            const rows = [given].flat().map((row) => stored(table, row));

            this.#rows.set(table, [...this.of(table), ...rows]);

            return rows;
          }),
      }),
      update: (table: PgTable) => ({
        set: (given: Row) =>
          Query.of((query) => {
            const matches = query.matching(table);
            const changed = this.of(table).filter(matches);

            this.#rows.set(
              table,
              this.of(table).map((row) =>
                changed.includes(row)
                  ? stored(table, { ...row, ...changedIn(given) })
                  : row,
              ),
            );

            return changed;
          }),
      }),
      delete: (table: PgTable) =>
        Query.of((query) =>
          this.remove(table, this.of(table).filter(query.matching(table))),
        ),
    };

    return database;
  }
}
