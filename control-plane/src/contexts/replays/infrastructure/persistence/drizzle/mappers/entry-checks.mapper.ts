import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import type { StoredEntryChecks } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';

export const checksOf = (
  stored: StoredEntryChecks | null,
): ChangeChecks | null => stored && ChangeChecks.rehydrate(stored);

export const checksRow = (
  checks: ChangeChecks | null,
): StoredEntryChecks | null =>
  checks && {
    state: checks.state,
    failedAt: [...checks.failedAt],
    why: checks.why,
  };

// A late review could once put first checks back to running after their recheck was asked for. Such a row loads without that recheck, as it has nothing to be compared with.
export const recheckOf = (stored: {
  readonly checks: StoredEntryChecks | null;
  readonly recheck: StoredEntryChecks | null;
}): ChangeChecks | null =>
  checksOf(stored.checks)?.conclusive === true
    ? checksOf(stored.recheck)
    : null;
