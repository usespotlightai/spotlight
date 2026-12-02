import { HeadCheckSuites } from '@github/domain/value-objects/head-check-suites.vo';
import type { StoredHeadChecks } from '@github/infrastructure/persistence/drizzle/schemas/pull-request.schema';

export const headChecksOf = (
  stored: StoredHeadChecks | null,
): HeadCheckSuites | null =>
  stored
    ? HeadCheckSuites.of({
        head: stored.head,
        pushed: stored.pushed,
        suites: stored.suites.map((each) => ({
          ...each,
          completedAt: new Date(each.completedAt),
          failed: each.failed ?? [],
        })),
      })
    : null;

export const storedHeadChecksOf = (
  headChecks: HeadCheckSuites | null,
): StoredHeadChecks | null =>
  headChecks
    ? {
        head: headChecks.head,
        pushed: headChecks.pushed,
        suites: headChecks.suites.map((each) => ({
          ...each,
          completedAt: each.completedAt.toISOString(),
          failed: [...each.failed],
        })),
      }
    : null;
