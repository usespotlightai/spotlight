import {
  PULL_REQUEST_CHECKS_STATES,
  type PullRequestChecksState,
} from '@work/domain/value-objects/pull-request-checks.vo';

export const TASK_PULL_REQUEST_STATE_NAMES = [
  'draft',
  'open',
  'merged',
  'closed',
] as const;

export type TaskPullRequestState =
  (typeof TASK_PULL_REQUEST_STATE_NAMES)[number];

export interface TaskPullRequestSummary {
  readonly state: TaskPullRequestState;
  readonly title: string;
  readonly author: string | null;
  readonly authorImage: string | null;
  readonly additions: number | null;
  readonly deletions: number | null;
  readonly changedFiles: number | null;
  readonly updatedAt: Date;
  readonly checks: TaskPullRequestChecksDto | null;
}

export const TASK_PULL_REQUEST_CHECKS_STATES = PULL_REQUEST_CHECKS_STATES;

export interface TaskPullRequestChecksDto {
  readonly state: PullRequestChecksState;
  readonly failed: readonly string[];
}

export interface TaskPullRequestDto {
  readonly url: string;
  readonly summary: TaskPullRequestSummary | null;
}

export interface BoardPullRequestDto extends TaskPullRequestDto {
  readonly taskId: string;
}
