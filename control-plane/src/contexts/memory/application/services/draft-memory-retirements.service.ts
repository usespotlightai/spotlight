import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import { inertBlock } from '@memory/application/rendering/inert-markdown';
import { memoryRetirementMark } from '@memory/application/rendering/memory-commit-marks';
import type { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemoryRetirementVersionConflictError } from '@memory/domain/exceptions/memory-retirement-version-conflict.error';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

const DRAFTED_AT_ONCE = 2;

const bodyOf = (retirement: MemoryRetirement): string =>
  [
    `Spotlight found that the memory \`${retirement.key.value}\` kept not helping, so this deletes \`${retirement.path}\`.`,
    '',
    inertBlock(retirement.reason),
    '',
    'Merge to forget it, or close to keep it.',
    '',
  ].join('\n');

export class DraftMemoryRetirements implements PendingJobsPort {
  readonly name = 'Drafting memory retirement pull requests';

  readonly #loop: JobLoop<MemoryRetirement, MemoryRetirementId>;

  constructor(
    private readonly retirements: MemoryRetirementRepository,
    private readonly pullRequests: MemoryPullRequestsPort,
    private readonly clock: ClockPort,
    transaction: TransactionPort,
    logger: LoggerPort,
    reports: ErrorReportsPort,
    telemetry: TelemetryPort,
  ) {
    this.#loop = new JobLoop<MemoryRetirement, MemoryRetirementId>(
      {
        name: this.name,
        batchSize: DRAFTED_AT_ONCE,
        due: (now) => this.retirements.nextDueJob(now),
        find: (id) => this.retirements.withId(id),
        save: (retirement) => this.retirements.save(retirement),
        keyOf: (retirement) => retirement.id,
        ids: (retirement) => ({
          workspaceId: retirement.workspaceId.value,
          teamId: retirement.teamId.value,
        }),
        about: (retirement) => ({ key: retirement.key.value }),
        process: (retirement) => this.drafted(retirement),
        stale: (error) => error instanceof MemoryRetirementVersionConflictError,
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

  private async drafted(
    retirement: MemoryRetirement,
  ): Promise<MemoryRetirement> {
    const pullRequest = await this.pullRequests.draft({
      workspaceId: retirement.workspaceId,
      repository: retirement.repository,
      branch: `spotlight/forget-${retirement.id.value.slice(0, 8)}`,
      title: `Forget: ${retirement.key.value}`,
      body: bodyOf(retirement),
      files: [{ path: retirement.path, content: null }],
      expected: null,
      mark: memoryRetirementMark(retirement.id),
    });
    const hosted =
      pullRequest.kind === 'held' ? pullRequest.pullRequest : pullRequest;

    if (!hosted) {
      throw new InconsistentStateError(
        'memory retirement',
        'found its branch holding commits Spotlight did not write, with no pull request open from it',
      );
    }

    const url = PullRequestUrl.of(hosted.url);
    const opened = retirement.opened({ number: hosted.number, url });

    return pullRequest.kind === 'settled'
      ? opened.pullRequestSettled({
          url,
          merged: pullRequest.merged,
          at: this.clock.now(),
        })
      : opened;
  }
}
