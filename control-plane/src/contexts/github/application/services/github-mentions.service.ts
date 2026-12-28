import type { GitHubComment } from '@github/application/dto/github-comment.dto';
import type { GitHubDelivery } from '@github/application/dto/github-delivery.dto';
import type { GitHubAppPort } from '@github/application/ports/github-app.port';
import type { GitHubCommentParserPort } from '@github/application/ports/github-comment-parser.port';
import type { GitHubMentionsPort } from '@github/application/ports/github-mentions.port';
import { AppMention } from '@github/domain/services/app-mention';

export class GitHubMentions implements GitHubMentionsPort {
  constructor(
    private readonly parser: GitHubCommentParserPort,
    private readonly app: Pick<GitHubAppPort, 'slug'>,
  ) {}

  async mentionIn(delivery: GitHubDelivery): Promise<GitHubComment | null> {
    const comment = this.parser.commentIn(delivery);

    // A bot is not answered, so that no two answer each other without end.
    if (!comment || comment.byBot || !comment.body.includes('@')) {
      return null;
    }

    const slug = await this.app.slug();

    return AppMention.isIn(comment.body, slug)
      ? { ...comment, body: AppMention.withoutLeading(comment.body, slug) }
      : null;
  }
}
