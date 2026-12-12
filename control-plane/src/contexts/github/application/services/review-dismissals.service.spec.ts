import { ReviewDismissals } from '@github/application/services/review-dismissals.service';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const URL = PullRequestUrl.of('https://github.com/acme/app/pull/720');

describe('ReviewDismissals (R11-P3-23)', () => {
  it('says whether a person dismissed the review on the pull request', async () => {
    const dismissals = new ReviewDismissals({
      numbered: async (workspaceId, repository, number) =>
        workspaceId.equals(WORKSPACE) &&
        repository.value === 'acme/app' &&
        number === 720
          ? partial<PullRequest>({ dismissed: (id) => id === 6306287818 })
          : null,
    });

    expect(await dismissals.dismissed(WORKSPACE, URL, 6306287818)).toBe(true);
    expect(await dismissals.dismissed(WORKSPACE, URL, 1)).toBe(false);
    expect(
      await dismissals.dismissed(WorkspaceId.of('ws_2'), URL, 6306287818),
    ).toBe(false);
  });
});
