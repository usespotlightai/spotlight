import type {
  PullRequestMergeabilityDto,
  PullRequestPort,
} from '@github/application/ports/pull-request.port';
import type { BranchPushes } from '@github/application/services/branch-pushes.service';
import type { DeliveryOrigin } from '@github/application/services/pull-request-sync.service';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import type { MergeabilityDue } from '@github/domain/value-objects/mergeability-due.vo';
import { MergeabilityRead } from '@github/domain/value-objects/mergeability-read.vo';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const READ_MERGEABILITY_EVERY_MS = 30_000;

const ATTEMPTS = 3;

const BATCH = 20;

// GitHub's push activity can lag a fresh push: a conflict waits this many unknown reads for it, then counts as the head's own.
const ACTIVITY_WAITS = 3;

// A pass reads at most this many batches, so pull requests a busy base marked due are read within a few passes, and one pass never runs on while more come due.
const MOST_BATCHES = 5;

// Whether each open pull request merges into its base, read from GitHub when it opens, when its head moves and when its base moves.
export class PullRequestMergeability {
  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly connections: GitHubConnectionRepository,
    private readonly github: Pick<PullRequestPort, 'mergeabilityOf'>,
    private readonly pushes: Pick<BranchPushes, 'movedUnder'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // A push to the branch moves the base of each open pull request that merges into it, stacked ones too. Calls no GitHub API: the next pass reads each of them.
  async baseMoved(
    from: DeliveryOrigin,
    repository: Repository,
    branch: string,
    defaultBranch: string | null,
  ): Promise<void> {
    const connected = await this.connections.connectedWorkspaceOf(
      from.installation,
    );

    if (!connected?.equals(from.workspaceId)) {
      return;
    }

    const now = this.clock.now();

    for (const each of await this.pullRequests.openInto(
      from.workspaceId,
      repository,
      branch,
      defaultBranch,
    )) {
      await this.changing(from.workspaceId, each.url, (known) =>
        known.baseMoved(now),
      );
    }
  }

  // Reads the pull requests whose mergeability is due, a batch at a time, up to MOST_BATCHES. GitHub's allowance for background work running out holds only the pull requests of that installation until its reset, so one busy workspace never holds up another. A read that fails otherwise counts as unknown, so one pull request never holds up the rest.
  async readDue(): Promise<number> {
    const now = this.clock.now();
    const spent = new Map<string, Date>();
    const seen = new Set<string>();
    let read = 0;

    for (let batch = 0; batch < MOST_BATCHES; batch += 1) {
      const due = (
        await this.pullRequests.withMergeabilityDueBy(now, BATCH)
      ).filter((each) => !seen.has(each.url.value));

      if (due.length === 0) {
        return read;
      }

      for (const each of due) {
        seen.add(each.url.value);

        if (await this.readOne(each, now, spent)) {
          read += 1;
        }
      }
    }

    return read;
  }

  private async readOne(
    due: PullRequest,
    now: Date,
    spent: Map<string, Date>,
  ): Promise<boolean> {
    const allowance = `${due.workspaceId.value}\n${due.repository.host}\n${due.repository.owner.toLowerCase()}`;
    const resetsAt = spent.get(allowance);
    const asked = due.mergeabilityDue;

    if (resetsAt) {
      await this.changing(due.workspaceId, due.url, (known) =>
        known.mergeabilityHeldUntil(resetsAt),
      );
      return false;
    }

    try {
      await this.read(due, now);
      return true;
    } catch (error) {
      if (error instanceof UpstreamLimitError) {
        this.logger.info(
          { pullRequest: due.url.value, until: error.resetsAt.toISOString() },
          'GitHub’s allowance for background work is spent; reading whether pull requests merge after it resets',
        );
        spent.set(allowance, error.resetsAt);
        await this.changing(due.workspaceId, due.url, (known) =>
          known.mergeabilityHeldUntil(error.resetsAt),
        );
        return false;
      }

      this.logger.warn(
        {
          pullRequest: due.url.value,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Reading whether a pull request merges failed; it is read again later',
      );
      await this.changing(due.workspaceId, due.url, (known) =>
        this.unread(known, now, asked),
      );
      return false;
    }
  }

  private async read(due: PullRequest, now: Date): Promise<void> {
    const asked = due.mergeabilityDue;
    const answered = await this.github.mergeabilityOf({
      workspaceId: due.workspaceId,
      repository: due.repository,
      number: due.number,
    });

    const moved =
      answered.mergeable === false && due.mergeable !== false
        ? await this.movedUnderHead(due, answered)
        : false;
    const waiting =
      moved === null && asked?.unknownSoFar(ACTIVITY_WAITS) === false;
    const read = MergeabilityRead.of({
      state: answered.state,
      mergeable: answered.mergeable,
      branch: answered.branch,
      base: answered.base,
      baseMoved: moved === true,
    });

    await this.changing(due.workspaceId, due.url, (known) =>
      read.pending || waiting
        ? this.unread(known, now, asked)
        : known.readMergeability(read, now, asked),
    );
  }

  // Whether the base took work under the head after its push, by commit order. Asked only when the read may raise a conflict. Null when GitHub's activity does not say yet; in the end an unknown answer is no, so the conflict counts as the head's own (#1366).
  private async movedUnderHead(
    due: PullRequest,
    answered: PullRequestMergeabilityDto,
  ): Promise<boolean | null> {
    const { branch, base, head } = answered;

    if (!nonEmpty(branch) || !nonEmpty(base) || !nonEmpty(head)) {
      return false;
    }

    try {
      return await this.pushes.movedUnder(
        {
          workspaceId: due.workspaceId,
          repository: due.repository,
          branch,
          base,
        },
        head,
      );
    } catch (error) {
      if (error instanceof UpstreamLimitError) {
        throw error;
      }

      this.logger.warn(
        {
          pullRequest: due.url.value,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Reading whether the base moved under the head failed; it is read again',
      );
      return null;
    }
  }

  // Says when GitHub never answered within the reads: the pull request is read again on its next push or base move.
  private unread(
    known: PullRequest,
    now: Date,
    asked: MergeabilityDue | null,
  ): PullRequest {
    const unread = known.mergeabilityUnread(now, asked);

    if (unread.mergeabilityDue === null && known.mergeabilityDue !== null) {
      this.logger.warn(
        {
          pullRequest: known.url.value,
          reads: known.mergeabilityDue.unknownReads + 1,
        },
        'GitHub never said whether the pull request merges; it is read again when its head or base moves',
      );
    }

    return unread;
  }

  private async changing(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
    change: (pullRequest: PullRequest) => PullRequest,
  ): Promise<void> {
    for (let left = ATTEMPTS; ; left -= 1) {
      try {
        await this.transaction.inTransaction(async () => {
          const locked = await this.pullRequests.lockedAt(workspaceId, url);

          if (!locked) {
            return;
          }

          const changed = change(locked);

          if (changed !== locked) {
            await this.pullRequests.save(changed);
          }
        });
        return;
      } catch (error) {
        if (!(error instanceof PullRequestVersionConflictError) || left <= 1) {
          throw error;
        }
      }
    }
  }
}
