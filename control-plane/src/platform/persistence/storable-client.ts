import { storableText } from '@platform/persistence/storable';
import { Client } from 'pg';

const storable = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return storableText(value);
  }

  return Array.isArray(value) ? value.map(storable) : value;
};

/** A client that replaces, in the texts it sends, what Postgres refuses to store. A jsonb column does so itself, as a text cannot tell an escaped NUL from a written one. */
export class StorableClient extends Client {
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
