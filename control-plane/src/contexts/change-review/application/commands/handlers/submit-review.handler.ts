import type { SubmitReviewCommand } from '@change-review/application/commands/submit-review.command';
import type { ReviewedCommits } from '@change-review/application/services/reviewed-commits.service';
import type { SubmitReview } from '@change-review/application/services/submit-review.service';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class SubmitReviewHandler implements CommandHandlerPort<
  SubmitReviewCommand,
  string
> {
  constructor(
    private readonly access: TeamWorkAccess,
    private readonly submitting: SubmitReview,
    private readonly reviewed: ReviewedCommits,
  ) {}

  async execute(command: SubmitReviewCommand): Promise<string> {
    try {
      const { task, author } = await this.access.actingInReview(
        command.teamId,
        command.taskId,
        command.viewerId,
      );

      const repository = RepositoryName.optional(command.repository);

      return (
        await this.submitting.submit({
          task,
          repository,
          author,
          verdict: command.verdict,
          body: command.body,
          reviewedCommit: await this.reviewed.onPage(
            task,
            repository,
            command.changeStack,
          ),
        })
      ).value;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
