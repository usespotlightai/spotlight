import type { CommitConfigPullRequestsPort } from '@insights/application/ports/commit-config-pull-requests.port';
import type { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import { ConfigChangeOutcomeVersionConflictError } from '@insights/domain/exceptions/config-change-outcome-version-conflict.error';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import type { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';

const LOOKED_UP_AT_ONCE = 4;

export class LinkConfigChangePullRequests implements PendingJobsPort {
  readonly name = 'Finding the pull requests of config changes';

  readonly #loop: JobLoop<ConfigChangeOutcome, ConfigChangeOutcomeId>;

  constructor(
    private readonly outcomes: ConfigChangeOutcomeRepository,
    private readonly pullRequests: CommitConfigPullRequestsPort,
    private readonly clock: ClockPort,
    transaction: TransactionPort,
    logger: LoggerPort,
    reports: ErrorReportsPort,
    telemetry: TelemetryPort,
  ) {
    this.#loop = new JobLoop<ConfigChangeOutcome, ConfigChangeOutcomeId>(
      {
        name: this.name,
        batchSize: LOOKED_UP_AT_ONCE,
        due: (now) => this.outcomes.nextDueJob(now),
        find: (outcomeId) => this.outcomes.find(outcomeId),
        save: (outcome) => this.outcomes.save(outcome),
        keyOf: (outcome) => outcome.id,
        ids: (outcome) => ({
          workspaceId: outcome.station.workspaceId.value,
          stationId: outcome.station.stationId.value,
        }),
        about: (outcome) => ({
          attempts: outcome.link.job?.attempts,
          lookups: outcome.link.lookups,
        }),
        process: (outcome) => this.lookedUp(outcome),
        stale: (error) =>
          error instanceof ConfigChangeOutcomeVersionConflictError,
      },
      transaction,
      clock,
      logger,
      reports,
      telemetry,
    );
  }

  processDue(): Promise<void> {
    return this.#loop.processDue();
  }

  idle(): Promise<void> {
    return this.#loop.idle();
  }

  private async lookedUp(
    outcome: ConfigChangeOutcome,
  ): Promise<ConfigChangeOutcome> {
    const { commit } = outcome.link;
    const found = commit
      ? await this.pullRequests.of(outcome.station.workspaceId, commit)
      : [];

    return outcome.linkedBy(found, this.clock.now());
  }
}
