import type { GitHubComment } from '@github/application/dto/github-comment.dto';
import type { GitHubDelivery } from '@github/application/dto/github-delivery.dto';

export interface GitHubCommentParserPort {
  // Null for a delivery that brings no new words.
  commentIn(delivery: GitHubDelivery): GitHubComment | null;
}
