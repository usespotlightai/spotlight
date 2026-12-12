import { InvalidConfigChangeOutcomeError } from '@insights/domain/exceptions/invalid-config-change-outcome.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface CommentPlace {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
}

export interface CommentParts extends CommentPlace {
  readonly requests: number;
  readonly job: PendingJob;
  readonly version: number;
}

const consistent = (parts: CommentParts): CommentParts => {
  if (!Number.isInteger(parts.requests) || parts.requests < 1) {
    throw new InconsistentStateError(
      'config change outcome comment',
      `has ${parts.requests} requests to post`,
    );
  }

  return parts;
};

export class ConfigChangeOutcomeComment {
  private deleted = false;

  private constructor(private readonly parts: CommentParts) {}

  static requested(place: CommentPlace): ConfigChangeOutcomeComment {
    return new ConfigChangeOutcomeComment({
      ...place,
      requests: 1,
      job: PendingJob.fresh(),
      version: 0,
    });
  }

  static rehydrate(parts: CommentParts): ConfigChangeOutcomeComment {
    return new ConfigChangeOutcomeComment(consistent(parts));
  }

  get place(): CommentPlace {
    return {
      workspaceId: this.parts.workspaceId,
      pullRequest: this.parts.pullRequest,
    };
  }

  get requests(): number {
    return this.parts.requests;
  }

  get job(): PendingJob {
    return this.parts.job;
  }

  get version(): number {
    return this.parts.version;
  }

  get jobExhausted(): boolean {
    return this.parts.job.exhausted;
  }

  get isDeleted(): boolean {
    return this.deleted;
  }

  isDue(now: Date): boolean {
    return this.parts.job.isDue(now);
  }

  requestedAgain(): ConfigChangeOutcomeComment {
    return this.copied({ requests: this.parts.requests + 1 });
  }

  leaseJob(now: Date): ConfigChangeOutcomeComment {
    if (!this.isDue(now) || this.jobExhausted) {
      throw new InvalidConfigChangeOutcomeError(
        'cannot post its pull request comment now',
      );
    }

    return this.copied({ job: this.parts.job.lease(now) });
  }

  scheduleRetry(now: Date): ConfigChangeOutcomeComment {
    return this.copied({ job: this.parts.job.scheduleRetry(now) });
  }

  // GitHub's allowance held the post: it is posted at the reset, and the hold costs no attempt.
  heldUntil(resetsAt: Date, now: Date): ConfigChangeOutcomeComment {
    return this.copied({
      job: this.parts.job.wait(now).scheduleRetryAt(resetsAt),
    });
  }

  postedThrough(requests: number): ConfigChangeOutcomeComment {
    return this.parts.requests > requests
      ? this.copied({ job: PendingJob.fresh() })
      : this.delete();
  }

  delete(): ConfigChangeOutcomeComment {
    const deleted = this.copied({});
    deleted.deleted = true;

    return deleted;
  }

  private copied(changed: Partial<CommentParts>): ConfigChangeOutcomeComment {
    return new ConfigChangeOutcomeComment(
      consistent({ ...this.parts, ...changed }),
    );
  }
}
