import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';

/** The line every commit Spotlight writes for a config pull request ends with. */
export const configCommitMark = (id: ConfigPullRequestId): string =>
  `Spotlight-Config-Change: ${id.value}`;
