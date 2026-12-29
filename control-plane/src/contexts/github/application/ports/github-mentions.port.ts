import type { GitHubComment } from '@github/application/dto/github-comment.dto';
import type { GitHubDelivery } from '@github/application/dto/github-delivery.dto';

export const GITHUB_MENTIONS = Symbol('GITHUB_MENTIONS');

export interface GitHubMentionsPort {
  // What somebody wrote to Spotlight, without its name at the start. Null when a delivery does not mention it.
  mentionIn(delivery: GitHubDelivery): Promise<GitHubComment | null>;
}
