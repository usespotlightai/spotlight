import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';

export const PULL_REQUEST_OPENING_HOLDS = Symbol('PULL_REQUEST_OPENING_HOLDS');

/** Pull requests GitHub's API limit kept runs from opening, one a task and repository, until Spotlight opens them. */
export interface PullRequestOpeningHoldsPort {
  /** Places the hold, or replaces the task's hold for the repository. */
  hold(hold: PullRequestOpeningHold): Promise<void>;
  due(now: Date, limit: number): Promise<readonly PullRequestOpeningHold[]>;
  release(taskId: TaskId, repository: Repository): Promise<void>;
}
