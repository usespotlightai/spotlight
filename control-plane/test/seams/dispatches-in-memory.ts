// The table of the dispatches, in memory, for the repository that writes and reads it.
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { DrizzleDispatchRepository } from '@work/infrastructure/persistence/drizzle/repositories/dispatch.repository';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import { getTableColumns, is, SQL } from 'drizzle-orm';
import { PgCustomColumn, PgDialect } from 'drizzle-orm/pg-core';

export type DispatchRow = Readonly<Record<string, unknown>>;

const DIALECT = new PgDialect();

const BY_ID = '"dispatch"."id" = $1';
const AT_VERSION = `(${BY_ID} and "dispatch"."version" = $2)`;

// What a row leaves out is the default of its column, and json is kept as the text that its column sends.
const stored = (given: DispatchRow): DispatchRow =>
  Object.fromEntries(
    Object.entries(getTableColumns(dispatch)).map(([property, column]) => {
      const byDefault = is(column.default, SQL) ? null : column.default;
      const value =
        (given[property] === undefined ? byDefault : given[property]) ?? null;

      return [
        property,
        value !== null && is(column, PgCustomColumn)
          ? JSON.parse(String(column.mapToDriverValue(value)))
          : value,
      ];
    }),
  );

// Only the two conditions the repository asks by.
const matching = (condition: SQL): ((row: DispatchRow) => boolean) => {
  const { sql, params } = DIALECT.sqlToQuery(condition);

  if (sql !== BY_ID && sql !== AT_VERSION) {
    throw new Error(`The table in memory cannot ask ${sql}`);
  }

  return ({ id, version }) =>
    id === params[0] && (params.length === 1 || version === params[1]);
};

export class DispatchesInMemory {
  // The events that the repository sent, each once its row was written.
  readonly events: DomainEvent[] = [];
  readonly repository = new DrizzleDispatchRepository(
    new DrizzleContext(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only what the repository asks of a database
      this.database() as unknown as DrizzleDatabase,
    ),
    {
      dispatch: async (events) => {
        this.events.push(...events);
      },
    },
  );
  #rows: readonly DispatchRow[] = [];

  // As an earlier version of Spotlight, or damage, left the row.
  change(change: DispatchRow): void {
    this.#rows = this.#rows.map((row) => stored({ ...row, ...change }));
  }

  private database() {
    const database = {
      transaction: <T>(work: (tx: unknown) => Promise<T>): Promise<T> =>
        work(database),
      select: () => ({
        from: () => ({
          where: (condition: SQL) => ({
            limit: async () => this.#rows.filter(matching(condition)),
          }),
        }),
      }),
      insert: () => ({
        values: (given: DispatchRow) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              if (this.#rows.some(({ id }) => id === given.id)) {
                return [];
              }

              this.#rows = [...this.#rows, stored(given)];

              return [given];
            },
          }),
        }),
      }),
      update: () => ({
        set: (given: DispatchRow) => ({
          where: (condition: SQL) => ({
            returning: async () => {
              const matches = matching(condition);
              const found = this.#rows.filter(matches);

              this.#rows = this.#rows.map((row) =>
                matches(row) ? stored({ ...row, ...given }) : row,
              );

              return found;
            },
          }),
        }),
      }),
    };

    return database;
  }
}
