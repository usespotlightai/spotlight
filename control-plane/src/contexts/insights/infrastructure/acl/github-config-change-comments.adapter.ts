import type { PullRequestCommentsPort } from '@github/application/ports/pull-request-comments.port';
import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type {
  ConfigChangeComment,
  ConfigChangeCommentsPort,
} from '@insights/application/ports/config-change-comments.port';

const OUTCOME_COMMENT_MARKER = '<!-- spotlight:config-change-outcome -->';

export class GitHubConfigChangeComments implements ConfigChangeCommentsPort {
  constructor(
    private readonly connections: WorkspaceConnectionsPort,
    private readonly comments: PullRequestCommentsPort,
  ) {}

  async post(comment: ConfigChangeComment): Promise<void> {
    const repository = comment.pullRequest.repository;

    if (
      repository === null ||
      !(await this.connections.isConnected(comment.workspaceId))
    ) {
      return;
    }

    await this.comments.upsert({
      workspaceId: comment.workspaceId,
      repository,
      pullRequest: comment.pullRequest,
      marker: OUTCOME_COMMENT_MARKER,
      body: comment.body,
    });
  }
}
