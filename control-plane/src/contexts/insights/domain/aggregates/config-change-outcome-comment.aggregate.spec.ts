import { ConfigChangeOutcomeComment } from '@insights/domain/aggregates/config-change-outcome-comment.aggregate';
import { InvalidConfigChangeOutcomeError } from '@insights/domain/exceptions/invalid-config-change-outcome.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T09:00:00.000Z');
const PLACE = {
  workspaceId: WorkspaceId.of('workspace_1'),
  pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
};

describe('the comment a pull request gets for its config change outcomes', () => {
  it('is due as soon as an outcome asks for it', () => {
    const comment = ConfigChangeOutcomeComment.requested(PLACE);

    expect(comment.requests).toBe(1);
    expect(comment.isDue(NOW)).toBe(true);
  });

  it('is not posted twice at once: a leased comment is no longer due, even when asked again', () => {
    const leased = ConfigChangeOutcomeComment.requested(PLACE).leaseJob(NOW);
    const askedAgain = leased.requestedAgain();

    expect(askedAgain.requests).toBe(2);
    expect(askedAgain.isDue(NOW)).toBe(false);
    expect(() => askedAgain.leaseJob(NOW)).toThrow(
      InvalidConfigChangeOutcomeError,
    );
  });

  it('is done once a post covered every request, and is due again when a request came during the post', () => {
    const leased = ConfigChangeOutcomeComment.requested(PLACE).leaseJob(NOW);

    expect(leased.postedThrough(leased.requests).isDeleted).toBe(true);

    const again = leased.requestedAgain().postedThrough(leased.requests);

    expect(again.isDeleted).toBe(false);
    expect(again.isDue(NOW)).toBe(true);
    expect(again.job.attempts).toBe(0);
  });

  it('waits for its backoff after a failed post', () => {
    const retried = ConfigChangeOutcomeComment.requested(PLACE)
      .leaseJob(NOW)
      .scheduleRetry(NOW);

    expect(retried.isDue(NOW)).toBe(false);
    expect(retried.isDue(new Date(NOW.getTime() + 60_000))).toBe(true);
  });

  it('refuses a stored comment nobody asked for', () => {
    expect(() =>
      ConfigChangeOutcomeComment.rehydrate({
        ...PLACE,
        requests: 0,
        job: PendingJob.fresh(),
        version: 3,
      }),
    ).toThrow(InconsistentStateError);
  });
});
