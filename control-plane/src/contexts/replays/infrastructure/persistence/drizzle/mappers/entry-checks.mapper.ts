import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { checkSkipOf } from '@replays/domain/value-objects/check-skip';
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

// A late review could once put first checks back to running after their recheck was asked for, a state no entry loads in.
export const checksLost = (stored: {
  readonly checks: StoredEntryChecks | null;
  readonly recheck: StoredEntryChecks | null;
}): boolean =>
  stored.recheck !== null && checksOf(stored.checks)?.pending === true;

// What such a row loads as: what its first checks found is lost, so they never ran for all Spotlight knows, and there is nothing to compare a recheck with.
export const LOST_CHECKS = {
  checks: ChangeChecks.rehydrate({
    state: 'unchecked',
    failedAt: [],
    why: checkSkipOf(null),
  }),
  recheck: null,
} as const;
