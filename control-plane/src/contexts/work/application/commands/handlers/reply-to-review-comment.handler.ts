import type {
  ReviewCommentReplied,
  ReviewCommentsPort,
} from '@github/application/ports/review-comments.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { EffectsPort } from '@shared-kernel/application/ports/effects.port';
import { performOnce } from '@shared-kernel/application/services/perform-once';
import type { ReplyToReviewCommentCommand } from '@work/application/commands/reply-to-review-comment.command';
import type { ReviewCommentReplyDto } from '@work/application/dto/review-comment-reply.dto';
import { RunWorksNoTaskError } from '@work/application/errors/run-works-no-task.error';
import { ToolAlreadyUsedError } from '@work/application/errors/tool-already-used.error';
import { ToolMayHaveTakenEffectError } from '@work/application/errors/tool-may-have-taken-effect.error';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { RunEffectScopes } from '@work/application/services/run-effect-scopes';
import type { RunLoader } from '@work/application/services/run-loader.service';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ReviewCommentHandle } from '@work/domain/value-objects/review-comment-handle.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

const NO_THREAD_TO_RESOLVE =
  'the comment is on the pull request, not on a line, so it has no thread to resolve';

interface Posted {
  readonly replied: ReviewCommentReplied;
  readonly body: string;
  readonly resolve: boolean;
}

const postedOf = (stored: unknown): Posted => {
  if (
    typeof stored === 'object' &&
    stored !== null &&
    'replied' in stored &&
    'body' in stored &&
    'resolve' in stored &&
    (stored.replied === 'in-thread' || stored.replied === 'on-pull-request') &&
    typeof stored.body === 'string' &&
    typeof stored.resolve === 'boolean'
  ) {
    return {
      replied: stored.replied,
      body: stored.body,
      resolve: stored.resolve,
    };
  }

  throw new Error('The stored reply to the review comment is not readable.');
};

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
      const handle = ReviewCommentHandle.for(at);
      const performed = await performOnce(
        this.effects,
        {
          scope: `${RunEffectScopes.ofRun(run.runId)}review-comment-reply`,
          key: handle,
          request: { body: command.body, resolve: command.resolve },
        },
        () =>
          this.reviewComments.reply({
            workspaceId: task.workspaceId,
            repository: toReply.repository,
            pullRequest: toReply.pullRequest,
            reviewComment: toReply.reviewComment.value,
            body: command.body,
            resolve: command.resolve,
          }),
        (replied) => ({
          kind: 'settles',
          stored: { replied, body: command.body, resolve: command.resolve },
        }),
      );

      if (performed.kind === 'may-have-taken-effect') {
        throw new ToolMayHaveTakenEffectError(`a reply to ${handle}`);
      }

      const posted =
        performed.kind === 'performed'
          ? {
              replied: performed.result,
              body: command.body,
              resolve: command.resolve,
            }
          : postedOf(performed.stored);

      await this.tasks.save(
        task.recordReviewCommentReply(run.runId, worked.at, at, {
          line,
          body: TaskNoteBody.of(posted.body),
          at: this.clock.now(),
          voice: Voice.station(run.runId),
        }),
      );

      const unresolved =
        posted.resolve && posted.replied === 'on-pull-request'
          ? NO_THREAD_TO_RESOLVE
          : null;

      if (performed.kind === 'replayed' && !performed.sameRequest) {
        throw new ToolAlreadyUsedError(`a reply to ${handle}`, {
          unresolved,
        });
      }

      return { unresolved };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
