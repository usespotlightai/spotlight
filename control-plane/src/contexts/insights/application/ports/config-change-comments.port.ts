import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CONFIG_CHANGE_COMMENTS = Symbol('INSIGHTS_CONFIG_CHANGE_COMMENTS');

export interface ConfigChangeComment {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
  readonly body: string;
}

export interface ConfigChangeCommentsPort {
  post(comment: ConfigChangeComment): Promise<void>;
}
