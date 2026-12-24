import {
  type CommitChecks,
  PullRequestChecks,
} from '@github/domain/value-objects/pull-request-checks.vo';
import type {
  StoredCommitChecks,
  StoredHeadChecks,
} from '@github/infrastructure/persistence/drizzle/schemas/pull-request.schema';

const commitChecksOf = (stored: StoredCommitChecks): CommitChecks => ({
  head: stored.head,
  suites: stored.suites.map((each) => ({
    ...each,
    completedAt: new Date(each.completedAt),
    failed: each.failed ?? [],
  })),
  reruns: (stored.reruns ?? []).map((each) => ({
    suite: each.suite,
    runs: [...each.runs],
    checks: [...(each.checks ?? [])],
    failedAt: new Date(each.failedAt),
    dueAt: new Date(each.dueAt),
    requestedAt:
      each.requestedAt === undefined ? null : new Date(each.requestedAt),
  })),
});

const storedCommitChecksOf = (checks: CommitChecks): StoredCommitChecks => ({
  head: checks.head,
  suites: checks.suites.map((each) => ({
    ...each,
    completedAt: each.completedAt.toISOString(),
    failed: [...each.failed],
  })),
  reruns: checks.reruns.map((each) => ({
    suite: each.suite,
    runs: [...each.runs],
    checks: [...each.checks],
    failedAt: each.failedAt.toISOString(),
    dueAt: each.dueAt.toISOString(),
    ...(each.requestedAt
      ? { requestedAt: each.requestedAt.toISOString() }
      : {}),
  })),
});

export const headChecksOf = (
  stored: StoredHeadChecks | null,
): PullRequestChecks | null =>
  stored
    ? PullRequestChecks.of({
        ...commitChecksOf(stored),
        pushed: stored.pushed,
        pushedAt:
          stored.pushedAt === undefined ? null : new Date(stored.pushedAt),
        elsewhere: (stored.elsewhere ?? []).map(commitChecksOf),
      })
    : null;

export const storedHeadChecksOf = (
  headChecks: PullRequestChecks | null,
): StoredHeadChecks | null =>
  headChecks
    ? {
        ...storedCommitChecksOf(headChecks),
        pushed: headChecks.pushed,
        ...(headChecks.pushedAt
          ? { pushedAt: headChecks.pushedAt.toISOString() }
          : {}),
        ...(headChecks.elsewhere.length > 0
          ? { elsewhere: headChecks.elsewhere.map(storedCommitChecksOf) }
          : {}),
      }
    : null;
