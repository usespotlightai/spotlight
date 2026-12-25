import { noteFailedConnection } from '@platform/persistence/drizzle/violations';
import { storableText } from '@platform/persistence/storable';
import { Client } from 'pg';

const storable = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return storableText(value);
  }

  return Array.isArray(value) ? value.map(storable) : value;
};

const noted = (error: unknown): unknown => {
  if (error instanceof Error) {
    noteFailedConnection(error);
  }

  return error;
};

/** The client of every pool. It replaces, in the texts it sends, what Postgres refuses to store. A jsonb column does so itself, as a text cannot tell an escaped NUL from a written one. */
export class StorableClient extends Client {
  // Outside a query nothing says that it was the database that could not be reached, so the failure is noted here.
  override connect(): Promise<this>;
  override connect(done: (error: Error) => void): void;
  override connect(done?: (error: Error) => void): Promise<this> | void {
    if (done === undefined) {
      return super.connect().then(
        () => this,
        (error: unknown) => {
          throw noted(error);
        },
      );
    }

    super.connect((error: Error, ...connected: unknown[]) => {
      noted(error);
      Reflect.apply(done, undefined, [error, ...connected]);
    });
  }

  // pg declares a query in many overloads, and each gives its values second.
  override query(query: unknown, values?: unknown, done?: unknown): never {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/unbound-method -- one call stands for all overloads, on this client
    return Reflect.apply(super.query, this, [
      query,
      storable(values),
      done,
    ]) as never;
  }
}
