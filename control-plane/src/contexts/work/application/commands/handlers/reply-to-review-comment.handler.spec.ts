import type {
  ReviewCommentReplied,
  ReviewCommentReply,
  ReviewCommentsPort,
} from '@github/application/ports/review-comments.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ReplyToReviewCommentHandler } from '@work/application/commands/handlers/reply-to-review-comment.handler';
import { ReplyToReviewCommentCommand } from '@work/application/commands/reply-to-review-comment.command';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type {
  LoadedRun,
  RunLoader,
} from '@work/application/services/run-loader.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { ReviewComment } from '@work/domain/value-objects/review-comment.vo';
import { describe, expect, it } from 'vitest';

const STATION = StationId.of('station_1');

const replyingTo = (place: ReviewCommentReplied) => {
  const sent: ReviewCommentReply[] = [];
  const saved: Task[] = [];
  const task: Task = partial<Task>({
    workspaceId: WorkspaceId.of('ws_1'),
    stationId: STATION,
    reviewCommentToReplyFrom: () => ({
      repository: Repository.of('acme/widgets'),
      pullRequest: PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
      reviewComment: partial<ReviewComment>({ value: 'IC_one' }),
    }),
    recordReviewCommentReply: (): Task => task,
  });

  const handler = new ReplyToReviewCommentHandler(
    partial<RunLoader>({
      actingBeyondItself: async () => ({
        run: partial<LoadedRun['run']>({ runId: RunId.of('run_1') }),
        worked: { task, at: STATION },
      }),
    }),
    partial<TaskRepository>({
      save: async (each: Task) => {
        saved.push(each);
      },
    }),
    partial<LineMapsPort>({ findByStation: async () => null }),
    partial<ReviewCommentsPort>({
      reply: async (reply) => {
        sent.push(reply);
        return place;
      },
    }),
    partial<ClockPort>({ now: () => new Date('2026-12-03T09:00:00.000Z') }),
  );

  const reply = (resolve: boolean) =>
    handler.execute(
      new ReplyToReviewCommentCommand(
        'run_1',
        'runner_1',
        'c3',
        'Fixed in 4a1c2b0.',
        resolve,
      ),
    );

  return { reply, sent, saved };
};

describe('ReplyToReviewCommentHandler', () => {
  it('replies and records it, with nothing left unresolved, on a comment on a line', async () => {
    const { reply, sent, saved } = replyingTo('in-thread');

    await expect(reply(true)).resolves.toEqual({ unresolved: null });
    expect(sent[0]).toMatchObject({ resolve: true, reviewComment: 'IC_one' });
    expect(saved).toHaveLength(1);
  });

  it('replies to a comment on the pull request and says it had no thread to resolve', async () => {
    const { reply, saved } = replyingTo('on-pull-request');

    const { unresolved } = await reply(true);

    expect(unresolved).toContain('no thread to resolve');
    expect(saved).toHaveLength(1);
  });

  it('says nothing about resolving where the reply did not ask to', async () => {
    const { reply } = replyingTo('on-pull-request');

    await expect(reply(false)).resolves.toEqual({ unresolved: null });
  });
});
