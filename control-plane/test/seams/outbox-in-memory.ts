// An outbox database in memory for the oracles of event delivery. It reads the conditions as the SQL that Spotlight writes for
// Postgres, so a condition that is lost or changed shows, and it refuses SQL that it does not know.
//
// It refuses another join, table or lock than the outbox uses, a write to a row that another server has locked (Postgres would wait), and every
// statement after one that failed until a savepoint is rolled back. It does not check the types and lengths of values, the constraints of the
// tables, or the columns that a select asks for, it starts each inserted delivery at the defaults of the table whatever the insert says, it has no limit on the number of parameters, and it knows no deadlock and no broken snapshot.
//
// It takes these for granted of Postgres: a transaction is seen whole once it commits, or not at all; a row that a transaction
// has locked is skipped by a claim until that transaction ends; a savepoint undoes only what came after it.
import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  eventDelivery,
  eventOutbox,
} from '@platform/persistence/drizzle/schemas/event.schema';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { getTableColumns, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

export interface OutboxRow {
  readonly id: string;
  readonly kind: string;
  readonly payload: unknown;
  readonly recordedAt: Date;
}

export interface DeliveryRow {
  readonly eventId: string;
  readonly subscriber: string;
  readonly attempts: number;
  readonly dueAt: Date;
  readonly deliveredAt: Date | null;
  readonly deadLetteredAt: Date | null;
  readonly lastError: string | null;
}

type Row = Readonly<Record<string, unknown>>;

const dialect = new PgDialect();

// The key of a column in a row, by the name that it has in SQL.
const KEYS: Readonly<Record<string, ReadonlyMap<string, string> | undefined>> =
  {
    event_delivery: new Map(
      Object.entries(getTableColumns(eventDelivery)).map(([key, column]) => [
        column.name,
        key,
      ]),
    ),
    event_outbox: new Map(
      Object.entries(getTableColumns(eventOutbox)).map(([key, column]) => [
        column.name,
        key,
      ]),
    ),
  };

const valueIn = (delivery: Row, event: Row, column: string): unknown => {
  const [table = '', name = ''] = column.slice(1, -1).split('"."');
  const key = KEYS[table]?.get(name);

  if (key === undefined) {
    throw new Error(`The outbox in memory has no ${column}`);
  }

  return table === 'event_delivery' ? delivery[key] : event[key];
};

// Rows are ordered only by moments here: a text has another order in Postgres than in JavaScript.
const momentIn = (delivery: Row, event: Row, column: string): number => {
  const value = valueIn(delivery, event, column);

  if (!(value instanceof Date)) {
    throw new Error(`The outbox in memory cannot order by ${column}`);
  }

  return value.getTime();
};

// Where the bracket that opens the text closes.
const closingOf = (text: string): number => {
  let depth = 0;

  for (let at = 0; at < text.length; at += 1) {
    depth += text[at] === '(' ? 1 : text[at] === ')' ? -1 : 0;

    if (depth === 0) {
      return at;
    }
  }

  return -1;
};

// The single conditions of ands within ands.
const conditionsOf = (text: string): string[] => {
  if (text.startsWith('(') && closingOf(text) === text.length - 1) {
    return conditionsOf(text.slice(1, -1));
  }

  const found = [''];
  let depth = 0;

  for (const part of text.split(/(\(|\)| and )/)) {
    depth += part === '(' ? 1 : part === ')' ? -1 : 0;

    if (part === ' and ' && depth === 0) {
      found.push('');
    } else {
      found[found.length - 1] += part;
    }
  }

  return found.length === 1 ? found : found.flatMap(conditionsOf);
};

const JOIN = '"event_outbox"."id" = "event_delivery"."event_id"';

const comparable = (value: unknown): unknown =>
  value instanceof Date ? value.getTime() : value;

const NAMED =
  /^\(("\w+"\."\w+"), ("\w+"\."\w+")\) in \(select \* from unnest\(\$(\d+)::text\[\], \$(\d+)::text\[\]\)\)$/;

const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : [];

const matching = (
  where: SQL | undefined,
): ((delivery: Row, event: Row) => boolean) => {
  if (!where) {
    throw new Error('The outbox in memory reads and writes no whole table');
  }

  const { sql: text, params } = dialect.sqlToQuery(where);
  const checks = conditionsOf(text).map((condition) => {
    const nothing = /^("\w+"\."\w+") is null$/.exec(condition);

    if (nothing) {
      return (delivery: Row, event: Row) =>
        valueIn(delivery, event, nothing[1]) === null;
    }

    const compared = /^("\w+"\."\w+") (=|<=) \$(\d+)$/.exec(condition);

    if (compared) {
      const [, column, sign, at] = compared;
      const param = params[Number(at) - 1];

      return (delivery: Row, event: Row) => {
        const value = valueIn(delivery, event, column);
        const one = comparable(value);
        const other =
          value instanceof Date ? new Date(String(param)).getTime() : param;

        // In SQL a comparison with null holds for no row.
        if (one === null || other === null) {
          return false;
        }

        return sign === '=' ? one === other : Number(one) <= Number(other);
      };
    }

    const named = NAMED.exec(condition);

    if (named) {
      const firsts = listOf(params[Number(named[3]) - 1]);
      const seconds = listOf(params[Number(named[4]) - 1]);

      return (delivery: Row, event: Row) =>
        firsts.some(
          (first, index) =>
            first === valueIn(delivery, event, named[1]) &&
            seconds[index] === valueIn(delivery, event, named[2]),
        );
    }

    throw new Error(`The outbox in memory cannot read ${condition}`);
  });

  return (delivery, event) => checks.every((check) => check(delivery, event));
};

const keyOf = ({
  eventId,
  subscriber,
}: Pick<DeliveryRow, 'eventId' | 'subscriber'>): string =>
  `${eventId} ${subscriber}`;

export type Trouble =
  // The next write to a delivery fails, and with it its transaction.
  | 'a write fails'
  // The next transaction that wrote something fails as it commits.
  | 'a commit fails'
  // The next one that wrote something commits, but its server never hears so.
  | 'an answer is lost';

interface Transaction {
  // A statement failed: Postgres refuses the next ones until a rollback, and a commit stores nothing.
  isAborted: boolean;
  deliveries: Map<string, DeliveryRow>;
  events: Map<string, OutboxRow>;
  readonly locked: Set<string>;
  committed: (() => void)[];
}

export class OutboxInMemory {
  deliveries = new Map<string, DeliveryRow>();
  events = new Map<string, OutboxRow>();
  trouble: Trouble | null = null;
  // What happens between the commit and the moment that its server hears that the answer is lost.
  meanwhile: (() => Promise<void>) | null = null;
  readonly locked = new Set<string>();

  // What one server has of it. A server that stopped can do nothing more.
  connection(): OutboxConnection {
    return new OutboxConnection(this);
  }
}

export class OutboxConnection {
  isStopped = false;
  #transaction: Transaction | null = null;

  constructor(private readonly outbox: OutboxInMemory) {}

  context(): DrizzleContext {
    // One thing at a time runs in a transaction here, so it needs no scope of its own.
    return partial<DrizzleContext>({
      db: this.db(),
      inTransaction: (work) => this.inTransaction(work),
      inSavepoint: (work) => this.inSavepoint(work),
      afterCommit: (then) => {
        if (this.#transaction) {
          this.#transaction.committed.push(then);
        } else {
          then();
        }
      },
    });
  }

  // The server is gone: what it had open is undone, and nobody hears of it.
  stop(): void {
    this.isStopped = true;
    this.#transaction?.locked.forEach((key) => this.outbox.locked.delete(key));
    this.#transaction = null;
  }

  private async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.#transaction) {
      return work();
    }

    this.reached();
    const transaction: Transaction = {
      isAborted: false,
      deliveries: new Map(),
      events: new Map(),
      locked: new Set(),
      committed: [],
    };
    this.#transaction = transaction;

    try {
      const result = await work();
      await this.committed(transaction);
      this.#transaction = null;
      transaction.committed.forEach((each) => {
        each();
      });

      return result;
    } finally {
      transaction.locked.forEach((key) => this.outbox.locked.delete(key));

      if (this.#transaction === transaction) {
        this.#transaction = null;
      }
    }
  }

  private async committed(transaction: Transaction): Promise<void> {
    const { deliveries, events, isAborted, locked } = transaction;

    if (this.isStopped) {
      throw new Error('this server has stopped');
    }
    if (isAborted) {
      return;
    }

    const trouble = this.outbox.trouble;
    const isHit =
      deliveries.size + events.size > 0 &&
      (trouble === 'a commit fails' || trouble === 'an answer is lost');

    if (isHit) {
      this.outbox.trouble = null;
    }

    if (isHit && trouble === 'a commit fails') {
      throw new Error('the database could not commit');
    }

    events.forEach((row, id) => this.outbox.events.set(id, row));
    deliveries.forEach((row, key) => this.outbox.deliveries.set(key, row));

    if (isHit) {
      locked.forEach((key) => this.outbox.locked.delete(key));
      locked.clear();
      this.#transaction = null;
      const { meanwhile } = this.outbox;
      this.outbox.meanwhile = null;
      await meanwhile?.();
      throw new Error('the connection to the database is gone');
    }
  }

  private async inSavepoint<T>(work: () => Promise<T>): Promise<T> {
    const transaction = this.#transaction;

    if (!transaction) {
      return this.inTransaction(work);
    }

    this.reached();
    const { deliveries, events, committed } = transaction;
    transaction.deliveries = new Map(deliveries);
    transaction.events = new Map(events);
    transaction.committed = [...committed];

    try {
      return await work();
    } catch (error) {
      transaction.deliveries = deliveries;
      transaction.events = events;
      transaction.committed = committed;
      transaction.isAborted = false;
      throw error;
    }
  }

  private reached(): void {
    if (this.isStopped) {
      throw new Error('this server has stopped');
    }
    if (this.#transaction?.isAborted) {
      throw new Error('current transaction is aborted');
    }
  }

  private failed(reason: string): Error {
    if (this.#transaction) {
      this.#transaction.isAborted = true;
    }

    return new Error(reason);
  }

  // As this server sees it: what is committed, and what its own transaction wrote.
  private rows(): (readonly [DeliveryRow, OutboxRow])[] {
    const events = new Map([
      ...this.outbox.events,
      ...(this.#transaction?.events ?? []),
    ]);

    return [
      ...new Map([
        ...this.outbox.deliveries,
        ...(this.#transaction?.deliveries ?? []),
      ]).values(),
    ].flatMap((delivery) => {
      const event = events.get(delivery.eventId);

      return event ? [[delivery, event] as const] : [];
    });
  }

  private write(rows: readonly DeliveryRow[]): void {
    this.reached();

    for (const row of rows) {
      const key = keyOf(row);

      if (this.outbox.locked.has(key) && !this.#transaction?.locked.has(key)) {
        throw this.failed('A write waits for a row that another server locked');
      }
      (this.#transaction ?? this.outbox).deliveries.set(keyOf(row), row);
    }
  }

  private db(): DrizzleContext['db'] {
    return partial<DrizzleContext['db']>({
      insert: partial<DrizzleContext['db']['insert']>((table: unknown) => ({
        values: async (values: unknown) => {
          this.reached();

          if (table === eventOutbox) {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            const row = values as OutboxRow;
            (this.#transaction ?? this.outbox).events.set(row.id, row);
          } else if (table === eventDelivery) {
            this.write(
              // oxlint-disable-next-line typescript/no-unsafe-type-assertion
              (values as readonly DeliveryRow[]).map((row) => ({
                attempts: 0,
                deliveredAt: null,
                deadLetteredAt: null,
                lastError: null,
                eventId: row.eventId,
                subscriber: row.subscriber,
                dueAt: row.dueAt,
              })),
            );
          } else {
            throw new Error('The outbox in memory has no such table');
          }
        },
      })),
      select: partial<DrizzleContext['db']['select']>(() => ({
        from: (table: unknown) => ({
          innerJoin: (joined: unknown, on: SQL) => ({
            where: (where: SQL) => ({
              orderBy: (...order: SQL[]) => ({
                limit: (most: number) => ({
                  for: async (
                    strength: string,
                    options: { of?: unknown; skipLocked?: boolean } = {},
                  ) => {
                    if (
                      table !== eventDelivery ||
                      joined !== eventOutbox ||
                      dialect.sqlToQuery(on).sql !== JOIN ||
                      strength !== 'update' ||
                      options.of !== eventDelivery
                    ) {
                      throw this.failed(
                        'The outbox in memory joins or locks only as a claim does',
                      );
                    }

                    return this.claimed(
                      where,
                      order,
                      most,
                      options.skipLocked === true,
                    );
                  },
                }),
              }),
            }),
          }),
        }),
      })),
      update: partial<DrizzleContext['db']['update']>((table: unknown) => ({
        set: (values: Partial<DeliveryRow>) => ({
          where: (where: SQL) => {
            if (table !== eventDelivery) {
              throw this.failed('The outbox in memory updates only deliveries');
            }
            const written = this.updated(values, where);

            return Object.assign(written, { returning: () => written });
          },
        }),
      })),
    });
  }

  private claimed(
    where: SQL,
    order: readonly SQL[],
    most: number,
    skipsLocked: boolean,
  ): readonly Row[] {
    this.reached();

    const columns = order.map((each) => {
      const ordered = /^("\w+"\."\w+") asc$/.exec(dialect.sqlToQuery(each).sql);

      if (!ordered) {
        throw new Error('The outbox in memory cannot order so');
      }

      return ordered[1];
    });
    const isMatching = matching(where);
    const due = this.rows()
      .filter(([delivery, event]) => isMatching({ ...delivery }, { ...event }))
      .sort((one, other) => {
        for (const column of columns) {
          const by =
            momentIn({ ...one[0] }, { ...one[1] }, column) -
            momentIn({ ...other[0] }, { ...other[1] }, column);

          if (by !== 0) {
            return by;
          }
        }

        return 0;
      });
    const free = due.filter(
      ([delivery]) => !this.outbox.locked.has(keyOf(delivery)),
    );

    if (free.length < due.length && !skipsLocked) {
      throw this.failed('A claim waits for the claim of another server');
    }

    const taken = free.slice(0, most);

    for (const [delivery] of taken) {
      this.outbox.locked.add(keyOf(delivery));
      this.#transaction?.locked.add(keyOf(delivery));
    }

    return taken.map(([delivery, event]) => ({ ...event, ...delivery }));
  }

  private async updated(
    values: Partial<DeliveryRow>,
    where: SQL,
  ): Promise<readonly Row[]> {
    this.reached();

    if (this.outbox.trouble === 'a write fails') {
      this.outbox.trouble = null;
      throw this.failed('the database refuses the write');
    }

    const isMatching = matching(where);
    const rows = this.rows()
      .filter(([delivery, event]) => isMatching({ ...delivery }, { ...event }))
      .map(([delivery]) => ({ ...delivery, ...values }));

    this.write(rows);

    return rows.map(({ eventId }) => ({ eventId }));
  }
}
