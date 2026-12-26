import { ConfigRepositoryError } from '@replays/application/errors/config-repository.error';
import type { ConfigRepositoryPort } from '@replays/application/ports/config-repository.port';
import {
  type FollowConfigPullRequests,
  type LiveConfigs,
  REVERT_WATCHED_FOR_MS,
} from '@replays/application/services/follow-config-pull-requests.service';
import type { StartProposedCanaries } from '@replays/application/services/start-proposed-canaries.service';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestVersionConflictError } from '@replays/domain/exceptions/config-pull-request-version-conflict.error';
import type {
  ConfigPullRequestPlace,
  ConfigPullRequestRepository,
} from '@replays/domain/repositories/config-pull-request.repository';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  Entry,
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { EverySoOften } from '@shared-kernel/application/services/every-so-often';

const CHECK_EVERY_MS = 6 * 60 * 60_000;

const CHECKED_PER_TICK = 20;

// Spotlight takes the moment it sees the station with a merged config as when the station took it.
const LIVE_CHECKED_EVERY_MS = 60 * 60_000;

const entryOf = ({ id, workspaceId }: ConfigPullRequestPlace): Entry => ({
  key: id.value,
  about: { workspaceId: workspaceId.value },
  named: { pullRequestId: id.value },
  // GitHub does not answer, or gives no access.
  expects: (error) =>
    error instanceof UpstreamError || error instanceof ConfigRepositoryError,
});

export class ReconcileConfigPullRequests implements PendingJobsPort {
  readonly name = 'Reconciling config pull requests with GitHub';

  // Each instance keeps its own hour: seeing a config live twice changes nothing.
  readonly #livePasses = new EverySoOften(LIVE_CHECKED_EVERY_MS);

  readonly #checks: EntriesApart;

  readonly #taken: EntriesApart;

  constructor(
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly configs: ConfigRepositoryPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly proposed: Pick<StartProposedCanaries, 'mergedLater'>,
    private readonly follow: Pick<FollowConfigPullRequests, 'liveSeen'>,
    apart: EntriesApartOf,
  ) {
    this.#checks = apart.job(this.name);
    this.#taken = apart.job('Merged configs at their stations', {
      longestMs: LIVE_CHECKED_EVERY_MS / 2,
    });
  }

  async processDue(): Promise<void> {
    const now = this.clock.now();
    const checkedBefore = new Date(now.getTime() - CHECK_EVERY_MS);

    for (const place of await this.pullRequests.dueForCheck(
      checkedBefore,
      CHECKED_PER_TICK,
      this.#checks.resting().map((each) => ConfigPullRequestId.of(each)),
    )) {
      await this.#checks.work(entryOf(place), async () => {
        const due = await this.pullRequests.find(place.id);

        // It may have closed since, or another control plane may have checked it.
        if (
          due?.current === 'opened' &&
          due.checkedAt &&
          due.checkedAt < checkedBefore
        ) {
          await this.reconciled(due);
        }
      });
    }

    await this.#livePasses.run(now, () => this.takenByStations(now));
  }

  // A station may have taken a merged config while Spotlight did not know of the merge yet, or could not read the station's config.
  private async takenByStations(now: Date): Promise<void> {
    const live: LiveConfigs = new Map();

    for (const place of await this.pullRequests.mergedNotTaken(
      new Date(now.getTime() - REVERT_WATCHED_FOR_MS),
    )) {
      await this.#taken.work(entryOf(place), async () => {
        const merged = await this.pullRequests.find(place.id);
        const next =
          merged?.current === 'merged'
            ? await this.liveSeen(merged, live)
            : merged;

        if (next && next !== merged) {
          await this.saved(next);
        }
      });
    }
  }

  private async liveSeen(
    merged: ConfigPullRequest,
    live?: LiveConfigs,
  ): Promise<ConfigPullRequest> {
    try {
      return await this.follow.liveSeen(merged, live);
    } catch (error) {
      this.logger.warn(
        { err: error, pullRequestId: merged.id.value },
        'Could not tell whether a station has a merged config; Spotlight looks again within the hour',
      );
      return merged;
    }
  }

  private async reconciled(due: ConfigPullRequest): Promise<void> {
    const at = due.hostPullRequest;
    const claimed = at ? await this.claimed(due) : null;

    if (!at || !claimed) {
      return;
    }

    const status = await this.configs.statusOf(due.workspaceId, at);

    // An unused skill's removal GitHub would not merge when it opened, as while its required checks ran, is tried again.
    if (status.state === 'open') {
      await this.proposed.mergedLater(claimed);
      return;
    }

    const closed = claimed.recordHostClose({
      merged: status.state === 'merged',
      at: status.closedAt ?? this.clock.now(),
    });

    await this.saved(
      closed.current === 'merged' ? await this.liveSeen(closed) : closed,
    );
  }

  private async claimed(
    due: ConfigPullRequest,
  ): Promise<ConfigPullRequest | null> {
    return (await this.saved(due.checked(this.clock.now())))
      ? this.pullRequests.find(due.id)
      : null;
  }

  private async saved(changed: ConfigPullRequest): Promise<boolean> {
    try {
      await this.transaction.inTransaction(() =>
        this.pullRequests.save(changed),
      );
      return true;
    } catch (error) {
      if (error instanceof ConfigPullRequestVersionConflictError) {
        return false;
      }
      throw error;
    }
  }
}
