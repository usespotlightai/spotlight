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
        reruns: (stored.reruns ?? []).map((each) => ({
          suite: each.suite,
          runs: [...each.runs],
          failedAt: new Date(each.failedAt),
          dueAt: new Date(each.dueAt),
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
        reruns: headChecks.reruns.map((each) => ({
          suite: each.suite,
          runs: [...each.runs],
          failedAt: each.failedAt.toISOString(),
          dueAt: each.dueAt.toISOString(),
        })),
      }
    : null;
