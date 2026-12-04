import type {
  ReviewCommentReplied,
  ReviewCommentsPort,
} from '@github/application/ports/review-comments.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { EffectsPort } from '@shared-kernel/application/ports/effects.port';
import { settlingOfError } from '@shared-kernel/application/services/perform-once';
import type { ReplyToReviewCommentCommand } from '@work/application/commands/reply-to-review-comment.command';
import type { ReviewCommentReplyDto } from '@work/application/dto/review-comment-reply.dto';
import { RunWorksNoTaskError } from '@work/application/errors/run-works-no-task.error';
import { ToolAlreadyUsedError } from '@work/application/errors/tool-already-used.error';
import { ToolMayHaveTakenEffectError } from '@work/application/errors/tool-may-have-taken-effect.error';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunLoader } from '@work/application/services/run-loader.service';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ReviewCommentHandle } from '@work/domain/value-objects/review-comment-handle.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

const NO_THREAD_TO_RESOLVE =
  'the comment is on the pull request, not on a line, so it has no thread to resolve';

const textOrNull = (stored: unknown): string | null =>
  typeof stored === 'string' ? stored : null;

export class ReplyToReviewCommentHandler implements CommandHandlerPort<
  ReplyToReviewCommentCommand,
  ReviewCommentReplyDto
> {
  constructor(
    private readonly runs: RunLoader,
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly reviewComments: ReviewCommentsPort,
    private readonly clock: ClockPort,
    private readonly effects: EffectsPort,
  ) {}

  async execute(
    command: ReplyToReviewCommentCommand,
  ): Promise<ReviewCommentReplyDto> {
    try {
      const { run, worked } = await this.runs.actingBeyondItself(
        command.runId,
        command.runnerId,
        'reply to a review comment',
      );

      if (!worked) {
        throw new RunWorksNoTaskError('reply to a review comment');
      }

      const { task } = worked;
      const at = ReviewCommentHandle.of(command.handle);
      const toReply = task.reviewCommentToReplyFrom(run.runId, worked.at, at);
      const line = await this.lines.findByStation(task.stationId);
      const effect = {
        scope: `run:${run.runId.value}:review-comment-reply`,
        key: ReviewCommentHandle.for(at),
        request: { body: command.body, resolve: command.resolve },
      };
      const earlier = await this.effects.claim(effect);

      if (earlier.state === 'started') {
        throw new ToolMayHaveTakenEffectError(
          `a reply to ${ReviewCommentHandle.for(at)}`,
        );
      }

      if (earlier.state === 'settled') {
        if (!earlier.sameRequest) {
          throw new ToolAlreadyUsedError(
            `a reply to ${ReviewCommentHandle.for(at)}`,
            {
              unresolved: earlier.result,
            },
          );
        }

        return { unresolved: textOrNull(earlier.result) };
      }

      let replied: ReviewCommentReplied;

      try {
        // Post to the host before you record the reply. Then the trail never has a reply that the pull request does not have.
        replied = await this.reviewComments.reply({
          workspaceId: task.workspaceId,
          repository: toReply.repository,
          pullRequest: toReply.pullRequest,
          reviewComment: toReply.reviewComment.value,
          body: command.body,
          resolve: command.resolve,
        });
      } catch (error) {
        if (settlingOfError(error).kind === 'releases') {
          await this.effects.release(effect);
        }
        throw error;
      }

      await this.tasks.save(
        task.recordReviewCommentReply(run.runId, worked.at, at, {
          line,
          body: TaskNoteBody.of(command.body),
          at: this.clock.now(),
          voice: Voice.station(run.runId),
        }),
      );

      const unresolved =
        command.resolve && replied === 'on-pull-request'
          ? NO_THREAD_TO_RESOLVE
          : null;

      await this.effects.settle(effect, unresolved);

      return { unresolved };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
