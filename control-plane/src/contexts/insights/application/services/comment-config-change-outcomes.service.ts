import type { ConfigChangeCommentsPort } from '@insights/application/ports/config-change-comments.port';
import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import type { StationNamesPort } from '@insights/application/ports/station-names.port';
import { outcomesCommentOf } from '@insights/application/rendering/config-change-outcome-words';
import {
  type CommentPlace,
  ConfigChangeOutcomeComment,
} from '@insights/domain/aggregates/config-change-outcome-comment.aggregate';
import type { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import type { ConfigChangeOutcomeCommentRepository } from '@insights/domain/repositories/config-change-outcome-comment.repository';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const POSTED_AT_ONCE = 4;

export interface OutcomeCommentSources {
  readonly outcomes: ConfigChangeOutcomeRepository;
  readonly requests: ConfigChangeOutcomeCommentRepository;
  readonly stations: StationNamesPort;
}

export class CommentConfigChangeOutcomes implements PendingJobsPort {
  readonly name = 'Commenting config change outcomes on pull requests';

  constructor(
    private readonly sources: OutcomeCommentSources,
    private readonly comments: ConfigChangeCommentsPort,
    private readonly locks: ConfigChangeOutcomeLocksPort,
    private readonly clock: ClockPort,
    private readonly reports: ErrorReportsPort,
    private readonly logger: LoggerPort,
  ) {}

  async concluded(event: ConfigChangeOutcomeConcluded): Promise<void> {
    const outcome = await this.sources.outcomes.find(event.outcomeId);
    const pullRequest = outcome?.pullRequest ?? null;

    if (!outcome?.closing || pullRequest === null) {
      return;
    }

    const place = { workspaceId: outcome.station.workspaceId, pullRequest };

    await this.locked(place, async () => {
      const requested = await this.sources.requests.find(place);

      await (requested
        ? this.sources.requests.save(requested.requestedAgain())
        : this.sources.requests.add(
            ConfigChangeOutcomeComment.requested(place),
          ));
    });
  }

  async processDue(): Promise<void> {
    const due = await this.sources.requests.due(
      this.clock.now(),
      POSTED_AT_ONCE,
    );

    await Promise.all(due.map((place) => this.posted(place)));
  }

  private async posted(place: CommentPlace): Promise<void> {
    const leased = await this.leased(place);

    if (!leased) {
      return;
    }

    try {
      await this.commented(place);
    } catch (error) {
      if (error instanceof UpstreamLimitError) {
        await this.settled(place, (latest) =>
          latest.heldUntil(error.resetsAt, this.clock.now()),
        );
        return;
      }

      this.logger.error(
        {
          err: error,
          workspaceId: place.workspaceId.value,
          pullRequest: place.pullRequest.value,
        },
        this.name,
      );
      await this.settled(place, (latest) =>
        latest.scheduleRetry(this.clock.now()),
      );
      return;
    }

    await this.settled(place, (latest) =>
      latest.postedThrough(leased.requests),
    );
  }

  private leased(
    place: CommentPlace,
  ): Promise<ConfigChangeOutcomeComment | null> {
    return this.locked(place, async () => {
      const found = await this.sources.requests.find(place);
      const now = this.clock.now();

      if (!found?.isDue(now)) {
        return null;
      }

      if (found.jobExhausted) {
        await this.sources.requests.save(found.delete());
        this.reports.report(
          new Error(`${this.name}: gave up on a comment that kept failing`),
          { source: this.name, workspaceId: place.workspaceId.value },
        );
        return null;
      }

      const lease = found.leaseJob(now);
      await this.sources.requests.save(lease);

      return lease;
    });
  }

  private settled(
    place: CommentPlace,
    next: (latest: ConfigChangeOutcomeComment) => ConfigChangeOutcomeComment,
  ): Promise<void> {
    return this.locked(place, async () => {
      const latest = await this.sources.requests.find(place);

      if (latest) {
        await this.sources.requests.save(next(latest));
      }
    });
  }

  private async commented(place: CommentPlace): Promise<void> {
    const linked = (
      await this.sources.outcomes.linkedTo(place.workspaceId, place.pullRequest)
    ).filter((each) => each.closing !== null && each.settled);

    if (linked.length === 0) {
      return;
    }

    const named = [];

    for (const each of linked) {
      named.push({
        outcome: each,
        stationName: await this.sources.stations.nameOf(each.station.stationId),
      });
    }

    await this.comments.post({ ...place, body: outcomesCommentOf(named) });
  }

  private locked<T>(place: CommentPlace, work: () => Promise<T>): Promise<T> {
    return this.locks.atPullRequest(place.workspaceId, place.pullRequest, work);
  }
}
