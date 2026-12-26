import type { CheckRunsPort } from '@github/application/ports/check-runs.port';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import type {
  PullRequestPlace,
  PullRequestRepository,
} from '@github/domain/repositories/pull-request.repository';
import type { SuiteRerun } from '@github/domain/value-objects/pull-request-checks.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { textOfError } from '@shared-kernel/application/services/text-of-error';

export const RERUN_EVERY_MS = 30_000;

const BATCH = 50;

// The change waits for the checks, so one that fails is not left out for long.
const LONGEST_REST_MS = 5 * 60_000;

const keyOf = ({ workspaceId, url }: PullRequestPlace): string =>
  `${workspaceId.value} ${url.value}`;

interface Claimed {
  readonly pullRequest: PullRequest;
  readonly reruns: readonly SuiteRerun[];
}

export class InfrastructureReruns {
  readonly #entries: EntriesApart;

  // Those that failed, by the key they rest under.
  readonly #failed = new Map<string, PullRequestPlace>();

  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly checkRuns: CheckRunsPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job('Infrastructure reruns', {
      longestMs: LONGEST_REST_MS,
    });
  }

  async rerunDue(): Promise<number> {
    const now = this.clock.now();
    const due = await this.pullRequests.withInfrastructureRerunsDueBy(
      now,
      BATCH,
      this.resting(),
    );
    let requested = 0;

    for (const place of due) {
      const key = keyOf(place);
      const worked = await this.#entries.work(
        {
          key,
          about: { workspaceId: place.workspaceId.value },
          named: { pullRequest: place.url.value },
        },
        () => this.rerunAt(place, now),
      );

      if (worked.kind === 'done') {
        requested += worked.value;
      } else {
        this.#failed.set(key, place);
      }
    }

    return requested;
  }

  private resting(): readonly PullRequestPlace[] {
    const resting = new Set(this.#entries.resting());

    for (const key of this.#failed.keys()) {
      if (!resting.has(key)) {
        this.#failed.delete(key);
      }
    }

    return [...this.#failed.values()];
  }

  private async rerunAt(place: PullRequestPlace, now: Date): Promise<number> {
    const claimed = await this.claimed(place, now);
    let requested = 0;

    if (claimed) {
      for (const rerun of claimed.reruns) {
        requested += await this.rerun(claimed.pullRequest, rerun);
      }
    }

    return requested;
  }

  private claimed(
    { workspaceId, url }: PullRequestPlace,
    now: Date,
  ): Promise<Claimed | null> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.pullRequests.lockedAt(workspaceId, url);
      const reruns = locked?.dueReruns(now) ?? [];

      if (locked && reruns.length > 0) {
        await this.pullRequests.save(
          locked.requestReruns(
            reruns.map((each) => each.suite),
            now,
          ),
        );
      }

      return locked && { pullRequest: locked, reruns };
    });
  }

  // Asks GitHub to run each workflow run again. When GitHub refuses one, as without the App permission Actions: read and write, the checks reach the change as failed.
  private async rerun(
    pullRequest: PullRequest,
    rerun: SuiteRerun,
  ): Promise<number> {
    let requested = 0;

    for (const run of rerun.runs) {
      try {
        await this.checkRuns.rerunFailedJobs(
          pullRequest.workspaceId,
          pullRequest.repository,
          run,
        );
        requested += 1;
      } catch (error) {
        this.logger.warn(
          {
            pullRequest: pullRequest.url.value,
            run,
            reason: textOfError(error),
          },
          'GitHub would not run again checks that failed before they started; the GitHub App needs Actions: read and write',
        );
        await this.refused(pullRequest, rerun);

        return requested;
      }
    }

    return requested;
  }

  private refused(pullRequest: PullRequest, rerun: SuiteRerun): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.pullRequests.lockedAt(
        pullRequest.workspaceId,
        pullRequest.url,
      );

      if (locked) {
        await this.pullRequests.save(locked.refuseRerun(rerun));
      }
    });
  }
}
