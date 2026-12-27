import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

const MAX_LOOKS = 5;

export interface PullRequestShare {
  readonly pullRequest: PullRequestUrl;
  /** What the comment on the pull request says, null for no comment. */
  readonly body: string | null;
}

/**
 * Posts each share, then looks again until it says what was posted. Of several writers at once, the last one to write
 * therefore leaves the newest text, whatever it read before.
 */
export const postedUntilCurrent = async <Share extends PullRequestShare>(
  current: () => Promise<readonly Share[]>,
  post: (share: Share) => Promise<void>,
): Promise<void> => {
  const posted = new Map<string, string | null>();

  for (let look = 1; look <= MAX_LOOKS; look += 1) {
    const changed = (await current()).filter(
      ({ pullRequest, body }) => posted.get(pullRequest.value) !== body,
    );

    if (changed.length === 0) {
      return;
    }

    for (const share of changed) {
      await post(share);
      posted.set(share.pullRequest.value, share.body);
    }
  }
};
