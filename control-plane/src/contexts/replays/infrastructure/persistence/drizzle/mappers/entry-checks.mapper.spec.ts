import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import {
  checksOf,
  checksRow,
  recheckOf,
} from '@replays/infrastructure/persistence/drizzle/mappers/entry-checks.mapper';
import type { StoredEntryChecks } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { describe, expect, it } from 'vitest';

const storedAs = (
  state: string,
  failedAt: readonly string[] = [],
  why: string | null = null,
): StoredEntryChecks => ({ state, failedAt, why });

describe('entry checks mapper', () => {
  it('stores the checks of a run and loads the same ones back', () => {
    const rows = [
      storedAs('failed', ['the whole change']),
      storedAs('unchecked', [], 'queue-timeout'),
      storedAs('passed'),
    ];

    expect(rows.map((each) => checksRow(checksOf(each)))).toEqual(rows);
    expect(checksRow(ChangeChecks.checking())).toEqual(storedAs('checking'));
    expect(checksOf(null)).toBeNull();
    expect(checksRow(null)).toBeNull();
  });

  it('loads a recheck beside first checks that passed or failed', () => {
    for (const first of ['passed', 'failed']) {
      expect(
        recheckOf({ checks: storedAs(first), recheck: storedAs('checking') })
          ?.state,
      ).toBe('checking');
    }
    expect(recheckOf({ checks: storedAs('passed'), recheck: null })).toBeNull();
  });

  it('loads a run whose first checks were stored as running after its recheck was asked for, without that recheck', () => {
    for (const first of ['checking', 'generating', 'unchecked', 'absent']) {
      expect(
        recheckOf({ checks: storedAs(first), recheck: storedAs('passed') }),
      ).toBeNull();
    }
    expect(recheckOf({ checks: null, recheck: storedAs('passed') })).toBeNull();
  });
});
