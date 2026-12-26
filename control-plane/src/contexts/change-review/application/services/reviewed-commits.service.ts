import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import {
  assertChangeOfTask,
  commitReviewedIn,
  commitShownBy,
} from '@change-review/domain/services/reviewed-commit';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import type { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class ReviewedCommits {
  constructor(
    private readonly stacks: ChangeStackRepository,
    private readonly work: WorkPort,
  ) {}

  /** The commit of the change that was on the page. An older page does not say which change that was. */
  async onPage(
    task: ReviewedTask,
    repository: RepositoryName | null,
    changeStack: string | null,
  ): Promise<CommitSha | null> {
    if (changeStack === null) {
      return null;
    }

    const stack = assertChangeOfTask(
      await this.stacks.find(ChangeStackId.of(changeStack)),
      { taskId: task.id, repository },
    );

    return commitShownBy(
      stack,
      stack.runId ? await this.work.commitsOfTurn(stack.runId) : null,
    );
  }

  async byAgent(runId: RunId, task: ReviewedTask): Promise<CommitSha | null> {
    return commitReviewedIn(
      await this.work.commitsOfTurn(runId),
      task.reviewedPullRequest,
    );
  }
}
