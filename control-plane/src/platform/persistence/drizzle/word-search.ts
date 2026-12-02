import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { and, type Column, ilike, or, type SQL } from 'drizzle-orm';

const LIKE_SPECIAL = /[\\%_]/g;

const escaped = (word: string): string => word.replace(LIKE_SPECIAL, '\\$&');

// Rows where each word of the search is in one of the columns, or begins one of the
// columns it may begin, in any case.
export const holdsEachWord = (
  search: SearchWords | null,
  columns: readonly (Column | SQL)[],
  beginnings: readonly (Column | SQL)[] = [],
): SQL | undefined =>
  search
    ? and(
        ...search.words.map((word) =>
          or(
            ...columns.map((column) => ilike(column, `%${escaped(word)}%`)),
            ...beginnings.map((column) => ilike(column, `${escaped(word)}%`)),
          ),
        ),
      )
    : undefined;
