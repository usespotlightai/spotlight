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
  Column,
  getTableColumns,
  getTableName,
  is,
  SQL,
  type Table,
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

const JOINED = /^"(\w+)"\."(\w+)" = "(\w+)"\."(\w+)"$/;

// A table that is read under another name is still the one it is stored as.
const storedNameOf = (table: Table): string =>
  String(Reflect.get(table, Symbol.for('drizzle:OriginalName')));

// One row of an answer: the row of each table in it, by the name it is read under, or null where a left join found none.
type Found = ReadonlyMap<string, Row | null>;

const propertyOf = (table: Table, name: string): string => {
  const found = Object.entries(getTableColumns(table)).find(
    ([, column]) => column.name === name,
  );

  if (!found) {
    throw new Error(`${getTableName(table)} has no column ${name}`);
  }

  return found[0];
};

const rowIn = (found: Found, table: Table): Row | null => {
  const row = found.get(getTableName(table));

  if (row === undefined) {
    throw new Error(`The query does not read ${getTableName(table)}`);
  }

  return row;
};

const valueIn = (found: Found, column: Column): unknown =>
  rowIn(found, column.table)?.[propertyOf(column.table, column.name)] ?? null;

// As Postgres orders them: numbers by their size, and nulls last.
const compared = (one: unknown, other: unknown): number => {
  if (one === other) {
    return 0;
  }

  if (one === null || other === null) {
    return one === null ? 1 : -1;
  }

  if (typeof one === 'number' && typeof other === 'number') {
    return one - other;
  }

  if (typeof one === 'string' && typeof other === 'string') {
    return one < other ? -1 : 1;
  }

  throw new Error('The tables in memory order only by numbers and texts');
};

interface Join {
  readonly table: PgTable;
  readonly on: SQL | undefined;
}

// A query answers once it is awaited, with what all its parts say by then.
class Query extends Promise<readonly Row[]> {
  // What follows an answer is no query.
  static get [Symbol.species]() {
    return Promise;
  }

  #where: SQL | undefined;
  #by: readonly Column[] = [];
  #joins: readonly Join[] = [];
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

  leftJoin(table: PgTable, on: SQL | undefined): this {
    this.#joins = [...this.#joins, { table, on }];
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

  // Every row stays, once for each row of the other table that the condition finds for it, or once with none.
  joined(
    table: PgTable,
    rows: readonly Row[],
    rowsOf: (table: PgTable) => readonly Row[],
  ): readonly Found[] {
    const tables = new Map<string, PgTable>([[getTableName(table), table]]);
    let found: readonly Found[] = rows.map(
      (row) => new Map([[getTableName(table), row]]),
    );

    for (const { table: other, on } of this.#joins) {
      const name = getTableName(other);

      if (tables.has(name)) {
        throw new Error(`The tables in memory read ${name} twice`);
      }

      tables.set(name, other);

      const meets = Query.meeting(tables, on);

      found = found.flatMap((each) => {
        const together = rowsOf(other)
          .map((row): Found => new Map([...each, [name, row]]))
          .filter(meets);

        return together.length > 0
          ? together
          : [new Map([...each, [name, null]])];
      });
    }

    return found;
  }

  // Only the condition the lines are joined by: that two columns are equal, which null is to nothing.
  private static meeting(
    tables: ReadonlyMap<string, PgTable>,
    on: SQL | undefined,
  ): (found: Found) => boolean {
    const { sql } = DIALECT.sqlToQuery(on ?? new SQL([]));
    const [, one = '', its = '', other = '', others = ''] =
      JOINED.exec(sql) ?? [];
    const [left, right] = [tables.get(one), tables.get(other)];

    if (!left || !right) {
      throw new Error(`The tables in memory cannot join on ${sql}`);
    }

    const [property, same] = [propertyOf(left, its), propertyOf(right, others)];

    return (found) => {
      const value = found.get(one)?.[property] ?? null;

      return value !== null && value === found.get(other)?.[same];
    };
  }

  // A table keeps no order of its own, so rows that are asked for in none come last first.
  ordered(found: readonly Found[]): readonly Found[] {
    return [...found].reverse().sort((one, other) => {
      for (const column of this.#by) {
        const order = compared(valueIn(one, column), valueIn(other, column));

        if (order !== 0) {
          return order;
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
  readonly #rows = new Map<string, readonly Row[]>();
  readonly context = new DrizzleContext(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only what the lines ask of a database
    this.database() as unknown as DrizzleDatabase,
  );

  // The lines that were made before new lines filed their maintenance by themselves.
  ageLines(): void {
    this.keep(
      line,
      this.of(line).map((row) => ({ ...row, maintenanceFileDefault: 'ask' })),
    );
  }

  private of(table: PgTable): readonly Row[] {
    return this.#rows.get(storedNameOf(table)) ?? [];
  }

  private keep(table: PgTable, rows: readonly Row[]): void {
    this.#rows.set(storedNameOf(table), rows);
  }

  private remove(table: PgTable, gone: readonly Row[]): readonly Row[] {
    this.keep(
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
      // Of a table that is asked for as a whole comes its row, or null where a left join found none.
      select: (columns?: Readonly<Record<string, Column | PgTable>>) => ({
        from: (table: PgTable) =>
          Query.of((query) => {
            const found = query.ordered(
              query.joined(
                table,
                this.of(table).filter(query.matching(table)),
                (other) => this.of(other),
              ),
            );

            if (!columns) {
              return found.map((each) => {
                if (each.size > 1) {
                  throw new Error('The tables in memory join only for columns');
                }

                return rowIn(each, table) ?? {};
              });
            }

            return found.map((each) =>
              Object.fromEntries(
                Object.entries(columns).map(([as, asked]) => [
                  as,
                  is(asked, Column) ? valueIn(each, asked) : rowIn(each, asked),
                ]),
              ),
            );
          }),
      }),
      insert: (table: PgTable) => ({
        values: (given: Row | readonly Row[]) =>
          Query.of(() => {
            const rows = [given].flat().map((row) => stored(table, row));

            this.keep(table, [...this.of(table), ...rows]);

            return rows;
          }),
      }),
      update: (table: PgTable) => ({
        set: (given: Row) =>
          Query.of((query) => {
            const matches = query.matching(table);
            const changed = this.of(table).filter(matches);

            this.keep(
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
