import type { ErrorAbout } from '@shared-kernel/application/ports/error-reports.port';
import { EntriesApartOf } from '@shared-kernel/application/services/entries-apart';

/** What a test throws for a database that cannot be reached. */
export class FakeOutage extends Error {}

export const entriesApart = (
  now: () => Date,
): {
  readonly apart: EntriesApartOf;
  readonly logged: Record<string, unknown>[];
  readonly warned: Record<string, unknown>[];
  readonly reported: { error: unknown; about: ErrorAbout }[];
} => {
  const logged: Record<string, unknown>[] = [];
  const warned: Record<string, unknown>[] = [];
  const reported: { error: unknown; about: ErrorAbout }[] = [];
  const quiet = (): void => undefined;

  return {
    logged,
    warned,
    reported,
    apart: new EntriesApartOf(
      { isOutage: (error) => error instanceof FakeOutage },
      { now, sleep: async () => undefined },
      {
        debug: quiet,
        info: quiet,
        warn: (fields) => {
          warned.push(fields);
        },
        error: (fields) => {
          logged.push(fields);
        },
      },
      { report: (error, about) => reported.push({ error, about }) },
    ),
  };
};
