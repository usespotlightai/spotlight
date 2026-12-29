import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { taskPullRequest } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';

export type OwnedPullRequestRow = Pick<
  typeof taskPullRequest.$inferSelect,
  | 'taskId'
  | 'url'
  | 'openedAt'
  | 'closedAt'
  | 'closeRouted'
  | 'merged'
  | 'stateAt'
  | 'routedMerged'
  | 'routedAt'
>;

export const OWNED_PULL_REQUEST_COLUMNS = {
  taskId: taskPullRequest.taskId,
  url: taskPullRequest.url,
  openedAt: taskPullRequest.openedAt,
  closedAt: taskPullRequest.closedAt,
  closeRouted: taskPullRequest.closeRouted,
  merged: taskPullRequest.merged,
  stateAt: taskPullRequest.stateAt,
  routedMerged: taskPullRequest.routedMerged,
  routedAt: taskPullRequest.routedAt,
};

export const toOwnedPullRequest = (
  row: OwnedPullRequestRow,
): OwnedPullRequest =>
  OwnedPullRequest.of(
    PullRequestUrl.of(row.url),
    row.openedAt,
    row.closedAt,
    row.closeRouted,
    row.merged,
    row.stateAt ?? row.closedAt,
    row.routedMerged,
    row.routedAt,
  );
