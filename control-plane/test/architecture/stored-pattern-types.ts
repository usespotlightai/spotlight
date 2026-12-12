import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import { itemAt } from '@shared-kernel/domain/item-at';

import { parsedAs } from '../support/body';
import { SOURCE_ROOT } from './source-index';

// The types each detector's patterns have had, oldest first, and the migration that moved the stored ones to each later type.
export type TypeHistory = Readonly<
  Record<
    string,
    readonly { readonly type: string; readonly migration: string | null }[]
  >
>;

const DRIZZLE = join(SOURCE_ROOT, '..', 'drizzle');

export const recordedTypes = (): TypeHistory =>
  parsedAs<TypeHistory>(
    readFileSync(join(__dirname, 'stored-pattern-types.json'), 'utf8'),
  );

export const detectorTypes = (): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(USAGE_DETECTOR_RULES).map(([detector, rule]) => [
      detector,
      rule.type,
    ]),
  );

const journaled = (): ReadonlySet<string> =>
  new Set(
    parsedAs<{ readonly entries: readonly { readonly tag: string }[] }>(
      readFileSync(join(DRIZZLE, 'meta', '_journal.json'), 'utf8'),
    ).entries.map((each) => each.tag),
  );

// A migration the journal leaves out never runs, so it moves nothing.
const migrationSql = (tag: string): string | null => {
  if (!journaled().has(tag)) {
    return null;
  }

  try {
    return readFileSync(join(DRIZZLE, `${tag}.sql`), 'utf8');
  } catch {
    return null;
  }
};

// A stored pattern keeps its type, and loading one whose detector now finds another type fails: a type change needs a migration of the stored ones.
export const storedTypeViolations = (
  history: TypeHistory,
  types: Readonly<Record<string, string>>,
  sqlOf: (tag: string) => string | null = migrationSql,
): readonly string[] =>
  Object.entries(types).flatMap(([detector, type]) => {
    const recorded = history[detector] ?? [];
    const now = itemAt(recorded, recorded.length - 1);

    if (!now) {
      return [
        `${detector} has no recorded type: add it to stored-pattern-types.json as ${type}`,
      ];
    }

    const moves = recorded.slice(1).flatMap((each) => {
      const sql = each.migration === null ? null : sqlOf(each.migration);

      return sql?.includes('UPDATE "pattern"') &&
        sql.includes(`"type" = '${each.type}'`) &&
        sql.includes(`"detector" = '${detector}'`)
        ? []
        : [
            `${detector} became ${each.type} without a migration that moves its stored patterns`,
          ];
    });

    return now.type === type
      ? moves
      : [
          ...moves,
          `${detector} finds patterns about ${type}, and stored ones are about ${now.type}: add a migration that moves them, then record it in stored-pattern-types.json`,
        ];
  });
