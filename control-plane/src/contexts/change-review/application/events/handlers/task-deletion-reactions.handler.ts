import type { ReviewDeliveriesPort } from '@change-review/application/ports/review-deliveries.port';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { DecisionSetRepository } from '@change-review/domain/repositories/decision-set.repository';
import type { PushDiffRepository } from '@change-review/domain/repositories/push-diff.repository';
import type { QuestionAnswerRepository } from '@change-review/domain/repositories/question-answer.repository';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ReviewRepository } from '@change-review/domain/repositories/review.repository';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class TaskDeletionReactions {
  constructor(
    private readonly deliveries: ReviewDeliveriesPort,
    private readonly reviews: ReviewRepository,
    private readonly comments: ReviewCommentRepository,
    private readonly checks: StackCheckRepository,
    private readonly answers: QuestionAnswerRepository,
    private readonly stacks: ChangeStackRepository,
    private readonly sets: DecisionSetRepository,
    private readonly diffs: PushDiffRepository,
  ) {}

  async dropDeliveries(taskId: TaskId): Promise<void> {
    await this.deliveries.dropTask(taskId);
  }

  async removeReviews(taskId: TaskId): Promise<void> {
    for (const review of await this.reviews.ofTask(taskId)) {
      await this.reviews.remove(review);
    }
  }

  async removeComments(taskId: TaskId): Promise<void> {
    for (const comment of await this.comments.ofTask(taskId)) {
      await this.comments.remove(comment);
    }
  }

  async removeChecks(taskId: TaskId): Promise<void> {
    for (const check of await this.checks.ofTask(taskId)) {
      await this.checks.remove(check.delete());
    }
  }

  async removeAnswers(taskId: TaskId): Promise<void> {
    for (const answer of await this.answers.ofTask(taskId)) {
      await this.answers.remove(answer);
    }
  }

  async removeStacks(taskId: TaskId): Promise<void> {
    for (const stack of await this.stacks.ofTask(taskId)) {
      await this.stacks.remove(stack);
    }
  }

  async removePushDiffs(taskId: TaskId): Promise<void> {
    for (const diff of await this.diffs.ofTask(taskId)) {
      await this.diffs.remove(diff.delete());
    }
  }

  async removeDecisions(taskId: TaskId): Promise<void> {
    const set = await this.sets.forTask(taskId);

    if (set) {
      await this.sets.remove(set);
    }
  }
}
