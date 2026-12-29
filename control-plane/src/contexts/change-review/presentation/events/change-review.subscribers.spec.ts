import type { ChangeStackReactions } from '@change-review/application/events/handlers/change-stack-reactions.handler';
import type { DecisionReactions } from '@change-review/application/events/handlers/decision-reactions.handler';
import type { ReviewReactions } from '@change-review/application/events/handlers/review-reactions.handler';
import type { StackCheckReactions } from '@change-review/application/events/handlers/stack-check-reactions.handler';
import type { TaskDeletionReactions } from '@change-review/application/events/handlers/task-deletion-reactions.handler';
import type { TeamDeletionReactions } from '@change-review/application/events/handlers/team-deletion-reactions.handler';
import type { ReviewWorkRunnersPort } from '@change-review/application/ports/review-work-runners.port';
import type { StickyCommentPosterPort } from '@change-review/application/ports/sticky-comment-poster.port';
import type { FollowPullRequests } from '@change-review/application/services/follow-pull-requests.service';
import type { HeldStacks } from '@change-review/application/services/held-stacks.service';
import type { ReceiveReviewComment } from '@change-review/application/services/receive-review-comment.service';
import type { SignalReviewing } from '@change-review/application/services/signal-reviewing.service';
import type { StackPushes } from '@change-review/application/services/stack-pushes.service';
import type { WakeSessionWaits } from '@change-review/application/services/wake-session-waits.service';
import { ChangeStackCompleted } from '@change-review/domain/events/change-stack-completed.event';
import { ChangeStackHeld } from '@change-review/domain/events/change-stack-held.event';
import { LeasedStackCheckDeleted } from '@change-review/domain/events/leased-stack-check-deleted.event';
import { PushDiffLeaseReleased } from '@change-review/domain/events/push-diff-lease-released.event';
import { PushDiffRecorded } from '@change-review/domain/events/push-diff-recorded.event';
import { PushDiffReservationDropped } from '@change-review/domain/events/push-diff-reservation-dropped.event';
import { ReviewCommentKnownOnGitHub } from '@change-review/domain/events/review-comment-known-on-github.event';
import { StackCheckLayersFailed } from '@change-review/domain/events/stack-check-layers-failed.event';
import { StackCheckLeaseReleased } from '@change-review/domain/events/stack-check-lease-released.event';
import { StackCheckReservationDropped } from '@change-review/domain/events/stack-check-reservation-dropped.event';
import { StackChecked } from '@change-review/domain/events/stack-checked.event';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import { changeReviewSubscribers } from '@change-review/presentation/events/change-review.subscribers';
import {
  ASSIST_SESSION_SETTLED,
  type AssistSessionSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/assist-session-settled.integration-event';
import type { DispatchEndedIntegrationEvent } from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import type { PullRequestClosedIntegrationEvent } from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import type { PullRequestOpenedIntegrationEvent } from '@shared-kernel/application/integration-events/pull-request-opened.integration-event';
import {
  PULL_REQUEST_PUSHED,
  type PullRequestPushedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-pushed.integration-event';
import type { ReviewCommentReceivedIntegrationEvent } from '@shared-kernel/application/integration-events/review-comment-received.integration-event';
import type { RunResumedIntegrationEvent } from '@shared-kernel/application/integration-events/run-resumed.integration-event';
import type { TaskDeletedIntegrationEvent } from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import type { TaskRunAssignedIntegrationEvent } from '@shared-kernel/application/integration-events/task-run-assigned.integration-event';
import type { TaskTurnAwaitedIntegrationEvent } from '@shared-kernel/application/integration-events/task-turn-awaited.integration-event';
import type { TeamDeletedIntegrationEvent } from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const RECEIVED: ReviewCommentReceivedIntegrationEvent = {
  kind: 'github.review-comment-received.v1',
  workspaceId: 'ws_1',
  action: 'created',
  pullRequest: 'https://github.com/acme/api/pull/7',
  commentId: 300,
  url: 'https://github.com/acme/api/pull/7#discussion_r300',
  path: 'src/a.ts',
  subject: 'line',
  side: 'old',
  line: 4,
  startLine: null,
  body: 'Why not a constant?',
  inReplyToId: null,
  login: 'octocat',
  byBot: false,
  outside: false,
  writtenAt: '2026-09-16T09:00:00.000Z',
  updatedAt: '2026-09-16T09:30:00.000Z',
  commitId: 'abc1234',
};

const receiving = () => {
  const receive = vi.fn(async () => {});
  const subscriber = changeReviewSubscribers(
    partial<ChangeStackReactions>({}),
    partial<StickyCommentPosterPort>({}),
    partial<TaskDeletionReactions>({}),
    partial<TeamDeletionReactions>({}),
    partial<ReviewReactions>({}),
    partial<ReceiveReviewComment>({ receive }),
    partial<SignalReviewing>({}),
    partial<StackCheckReactions>({}),
    partial<FollowPullRequests>({}),
    partial<DecisionReactions>({}),
    partial<ReviewWorkRunnersPort>({}),
    partial<StackPushes>({}),
    partial<WakeSessionWaits>({}),
    partial<HeldStacks>({}),
  ).find((each) => each.kinds.includes(RECEIVED.kind));

  if (!subscriber) {
    throw new Error('nobody receives a review comment');
  }

  return { subscriber, receive };
};

describe('change review receiving a review comment on GitHub', () => {
  it('receives it in the workspace GitHub named', async () => {
    const { subscriber, receive } = receiving();

    await subscriber.handle(RECEIVED, anOutboxRecord());

    expect(receive).toHaveBeenCalledWith({
      workspaceId: WorkspaceId.of('ws_1'),
      action: 'created',
      pullRequest: 'https://github.com/acme/api/pull/7',
      comment: {
        id: 300,
        url: 'https://github.com/acme/api/pull/7#discussion_r300',
        path: 'src/a.ts',
        subject: 'line',
        side: 'old',
        line: 4,
        startLine: null,
        body: 'Why not a constant?',
        inReplyToId: null,
        login: 'octocat',
        writtenAt: new Date('2026-09-16T09:00:00.000Z'),
        updatedAt: new Date('2026-09-16T09:30:00.000Z'),
      },
    });
  });

  it('receives one that GitHub sent without a time', async () => {
    const { subscriber, receive } = receiving();

    const unwritten: ReviewCommentReceivedIntegrationEvent = {
      ...RECEIVED,
      writtenAt: null,
    };

    await subscriber.handle(unwritten, anOutboxRecord());

    expect(receive).toHaveBeenCalledWith(
      expect.objectContaining({
        comment: expect.objectContaining({ writtenAt: null }) as unknown,
      }),
    );
  });
});

describe('change review knowing a comment on GitHub', () => {
  it('threads its early answers outside a transaction, so each is saved in its own', async () => {
    const onKnownOnGitHub = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({ onKnownOnGitHub }),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    ).find((each) => each.name === 'change-review.thread-early-answers');
    const known = new ReviewCommentKnownOnGitHub(
      ReviewCommentId.of('comment_1'),
      WorkspaceId.of('ws_1'),
      TaskId.of('task_1'),
    );

    await subscriber?.handle(known, anOutboxRecord());

    expect(subscriber?.kinds).toEqual([known.kind]);
    expect(subscriber?.callsOut).toBe(true);
    expect(onKnownOnGitHub).toHaveBeenCalledWith(known);
  });
});

describe('change review receiving a run begin and end', () => {
  const signalled = () => {
    const signal = vi.fn(async (_task: TaskId) => {});
    const subscribers = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({ signal }),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    );
    const receiving = (kind: string) => {
      const found = subscribers.find((each) => each.kinds.includes(kind));

      if (!found) {
        throw new Error(`nobody receives ${kind}`);
      }

      return found;
    };

    return { receiving, signal };
  };

  it('signals the review of a task when it is dispatched to a run', async () => {
    const { receiving, signal } = signalled();

    const handed: TaskRunAssignedIntegrationEvent = {
      kind: 'work.task-run-assigned.v1',
      taskId: 'task_1',
      workspaceId: 'ws_1',
      runId: 'run_1',
    };

    await receiving(handed.kind).handle(handed, anOutboxRecord());

    expect(signal).toHaveBeenCalledWith(TaskId.of('task_1'));
  });

  it('signals the review of a task when its run ends, a person’s turn too, and nothing for a run with no task', async () => {
    const { receiving, signal } = signalled();
    const subscriber = receiving('work.dispatch-ended.v1');

    const ofTask: DispatchEndedIntegrationEvent = {
      kind: 'work.dispatch-ended.v1',
      runId: 'run_1',
      workspaceId: 'ws_1',
      taskId: 'task_1',
      stationId: 'station_1',
      driver: 'line',
      handsOver: true,
      outcome: 'completed',
      failure: null,
      stopped: false,
    };
    const ofChat: DispatchEndedIntegrationEvent = {
      ...ofTask,
      runId: 'run_2',
      taskId: null,
    };

    await subscriber.handle(ofTask, anOutboxRecord());
    await subscriber.handle(ofChat, anOutboxRecord());
    const ofTurn: DispatchEndedIntegrationEvent = {
      ...ofTask,
      runId: 'run_3',
      driver: 'person',
      handsOver: false,
    };

    await subscriber.handle(ofTurn, anOutboxRecord());

    expect(signal).toHaveBeenCalledTimes(2);
    expect(signal).toHaveBeenCalledWith(TaskId.of('task_1'));
  });
});

describe('change review receiving a run end', () => {
  it('generates no decisions, since the run’s agent records its own', () => {
    const subscribers = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    );

    expect(
      subscribers
        .filter((each) => each.kinds.includes('work.dispatch-ended.v1'))
        .map((each) => each.name),
    ).toEqual([
      'change-review.signal-reviewed',
      'change-review.draft-settled-stacks-on-dispatch-ended',
    ]);
  });
});

describe('change review receiving a settled assist session', () => {
  it('wakes the job that waits for the session', async () => {
    const settled = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({ settled }),
      partial<HeldStacks>({}),
    ).find((each) => each.kinds.includes(ASSIST_SESSION_SETTLED));

    const event: AssistSessionSettledIntegrationEvent = {
      kind: ASSIST_SESSION_SETTLED,
      workspaceId: 'ws_1',
      purpose: 'change-review.grade',
      key: 'answer-1:1793613600000:1',
      outcome: 'submitted',
    };

    await subscriber?.handle(event, anOutboxRecord());

    expect(subscriber?.name).toBe(
      'change-review.wake-on-assist-session-settled',
    );
    expect(settled).toHaveBeenCalledWith({
      purpose: 'change-review.grade',
      key: 'answer-1:1793613600000:1',
    });
  });
});

describe('change review receiving a pull request close', () => {
  it('applies the close to the decisions of the task that has the pull request', async () => {
    const closed = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({ closed }),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    ).find((each) => each.name === 'change-review.apply-pull-request-close');

    const merged: PullRequestClosedIntegrationEvent = {
      kind: 'github.pull-request-closed.v1',
      workspaceId: 'ws_1',
      pullRequest: 'https://github.com/acme/api/pull/7',
      repository: 'acme/api',
      gitHubId: 707,
      merged: true,
      mergeCommit: 'c'.repeat(40),
      closedAt: '2026-09-21T09:30:00.000Z',
      stateAt: '2026-09-21T09:30:00.001Z',
    };

    await subscriber?.handle(merged, anOutboxRecord());

    expect(closed).toHaveBeenCalledWith({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
      repository: Repository.of('acme/api'),
      merge: { commit: 'c'.repeat(40) },
      closedAt: new Date('2026-09-21T09:30:00.000Z'),
      stateAt: new Date('2026-09-21T09:30:00.001Z'),
    });
  });
});

describe('change review receiving a stack’s check end', () => {
  const releasing = () => {
    const released = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({ checkReleased: released }),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    ).find(
      (each) => each.name === 'change-review.release-runner-of-checked-stack',
    );

    if (!subscriber) {
      throw new Error('nobody releases the runner of a checked stack');
    }

    return { subscriber, released };
  };

  it('releases the runner of a stack that passed its check', async () => {
    const { subscriber, released } = releasing();

    await subscriber.handle(
      new StackChecked(
        StackCheckId.first(ChangeStackId.of('stack_1')),
        RunId.of('run_1'),
        null,
        WorkspaceId.of('ws_1'),
        true,
        false,
        RepositoryStack.of({
          repository: null,
          startedAt: new Date('2026-10-02T09:00:00.000Z'),
        }),
        new Date('2026-10-02T09:30:00.000Z'),
        RunnerId.of('pooled_1'),
      ),
      anOutboxRecord(),
    );

    expect(released).toHaveBeenCalledWith(
      ChangeStackId.of('stack_1'),
      RunnerId.of('pooled_1'),
      new Date('2026-10-02T09:30:00.000Z'),
    );
  });

  it('releases the runner of a stack whose layers failed their check', async () => {
    const { subscriber, released } = releasing();

    await subscriber.handle(
      new StackCheckLayersFailed(
        StackCheckId.first(ChangeStackId.of('stack_1')),
        RunId.of('run_1'),
        RunnerId.of('pooled_1'),
      ),
      anOutboxRecord(),
    );

    expect(released).toHaveBeenCalledWith(
      ChangeStackId.of('stack_1'),
      RunnerId.of('pooled_1'),
      undefined,
    );
  });

  it('releases every runner of the stack when the event was recorded before it kept the runner', async () => {
    const { subscriber, released } = releasing();

    await subscriber.handle(
      new StackCheckLayersFailed(
        StackCheckId.first(ChangeStackId.of('stack_1')),
        RunId.of('run_1'),
      ),
      anOutboxRecord(),
    );

    expect(released).toHaveBeenCalledWith(
      ChangeStackId.of('stack_1'),
      null,
      undefined,
    );
  });
});

describe('change review receiving that the lease of a check ended', () => {
  it.each([
    [
      'the check was deleted',
      'change-review.release-runner-of-deleted-check',
      new LeasedStackCheckDeleted(
        StackCheckId.first(ChangeStackId.of('stack_1')),
        RunnerId.of('pooled_1'),
      ),
    ],
    [
      'another runner claimed it',
      'change-review.release-runner-of-lapsed-check',
      new StackCheckLeaseReleased(
        StackCheckId.first(ChangeStackId.of('stack_1')),
        RunnerId.of('pooled_1'),
      ),
    ],
  ])('releases the runner that had it when %s', async (_, name, event) => {
    const released = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({ checkReleased: released }),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    ).find((each) => each.name === name);

    if (!subscriber) {
      throw new Error(`nobody is ${name}`);
    }

    expect(subscriber.kinds).toEqual([event.kind]);
    await subscriber.handle(event, anOutboxRecord());

    expect(released).toHaveBeenCalledWith(
      ChangeStackId.of('stack_1'),
      RunnerId.of('pooled_1'),
    );
  });
});

describe('change review receiving a check drop the runner reserved for it', () => {
  const releasing = () => {
    const reservationDropped = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({ reservationDropped }),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    ).find((each) => each.name === 'change-review.release-reserved-runner');

    if (!subscriber) {
      throw new Error(
        'nobody releases a runner that a check no longer reserves',
      );
    }

    return { subscriber, reservationDropped };
  };

  it('releases the runner provisioned for it', async () => {
    const { subscriber, reservationDropped } = releasing();

    await subscriber.handle(
      new StackCheckReservationDropped(
        StackCheckId.first(ChangeStackId.of('stack_1')),
        WorkspaceId.of('ws_1'),
        RunnerId.of('pooled_1'),
      ),
      anOutboxRecord(),
    );

    expect(reservationDropped).toHaveBeenCalledWith(RunnerId.of('pooled_1'));
  });
});

describe('change review receiving a push to a pull request', () => {
  const subscribed = (name: string) => {
    const pushed = vi.fn(async () => {});
    const supersedeEarlier = vi.fn(async () => {});
    const diffReleased = vi.fn(async () => {});
    const reservationDropped = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({ diffReleased, reservationDropped }),
      partial<StackPushes>({ pushed, supersedeEarlier }),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    ).find((each) => each.name === name);

    if (!subscriber) {
      throw new Error(`nobody subscribes as ${name}`);
    }

    return {
      subscriber,
      pushed,
      supersedeEarlier,
      diffReleased,
      reservationDropped,
    };
  };

  it('hands the push to be diffed, in the workspace GitHub named, apart from the delivery transaction', async () => {
    const { subscriber, pushed } = subscribed(
      'change-review.diff-pushed-pull-request',
    );
    const event: PullRequestPushedIntegrationEvent = {
      kind: PULL_REQUEST_PUSHED,
      workspaceId: 'ws_1',
      pullRequest: 'https://github.com/acme/api/pull/7',
      repository: 'acme/api',
      head: 'b'.repeat(40),
      baseTip: 'a'.repeat(40),
      pushedBy: 'octocat',
      byBot: false,
      pushedAt: '2026-09-16T09:00:00.000Z',
    };

    await subscriber.handle(event, anOutboxRecord());

    expect(subscriber.callsOut).toBe(true);
    expect(pushed).toHaveBeenCalledWith({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: 'https://github.com/acme/api/pull/7',
      head: 'b'.repeat(40),
      baseTip: 'a'.repeat(40),
      pushedBy: 'octocat',
      byBot: false,
      pushedAt: new Date('2026-09-16T09:00:00.000Z'),
    });
  });

  it('supersedes the pushes before one recorded, apart from the transaction that recorded it', async () => {
    const { subscriber, supersedeEarlier } = subscribed(
      'change-review.supersede-earlier-pushes',
    );

    await subscriber.handle(
      new PushDiffRecorded(PushDiffId.of('diff_1'), WorkspaceId.of('ws_1')),
      anOutboxRecord(),
    );

    expect(subscriber.kinds).toEqual(['push-diff.recorded']);
    expect(subscriber.callsOut).toBe(true);
    expect(supersedeEarlier).toHaveBeenCalledWith(PushDiffId.of('diff_1'));
  });

  it('releases the runner of a push diff that ended', async () => {
    const { subscriber, diffReleased } = subscribed(
      'change-review.release-runner-of-push-diff',
    );

    await subscriber.handle(
      new PushDiffLeaseReleased(
        PushDiffId.of('diff_1'),
        RunnerId.of('pooled_1'),
      ),
      anOutboxRecord(),
    );
    await subscriber.handle(
      new PushDiffLeaseReleased(PushDiffId.of('diff_2')),
      anOutboxRecord(),
    );

    expect(diffReleased.mock.calls).toEqual([
      [PushDiffId.of('diff_1'), RunnerId.of('pooled_1')],
      // Recorded before the event kept the runner.
      [PushDiffId.of('diff_2'), null],
    ]);
  });

  it('releases the runner reserved for a push diff that no longer waits', async () => {
    const { subscriber, reservationDropped } = subscribed(
      'change-review.release-reserved-runner-of-push-diff',
    );

    await subscriber.handle(
      new PushDiffReservationDropped(
        PushDiffId.of('diff_1'),
        WorkspaceId.of('ws_1'),
        RunnerId.of('pooled_1'),
      ),
      anOutboxRecord(),
    );

    expect(reservationDropped).toHaveBeenCalledWith(RunnerId.of('pooled_1'));
  });
});

describe('change review removing what a deleted task or team owned', () => {
  const removeStacks = vi.fn(async () => {});
  const subscribers = changeReviewSubscribers(
    partial<ChangeStackReactions>({}),
    partial<StickyCommentPosterPort>({}),
    partial<TaskDeletionReactions>({}),
    partial<TeamDeletionReactions>({ removeStacks }),
    partial<ReviewReactions>({}),
    partial<ReceiveReviewComment>({}),
    partial<SignalReviewing>({}),
    partial<StackCheckReactions>({}),
    partial<FollowPullRequests>({}),
    partial<DecisionReactions>({}),
    partial<ReviewWorkRunnersPort>({}),
    partial<StackPushes>({}),
    partial<WakeSessionWaits>({}),
    partial<HeldStacks>({}),
  );

  it('removes each aggregate type in its own reaction, each aggregate in its own transaction', () => {
    const removing = subscribers.filter(
      (each) =>
        each.name.startsWith('change-review.remove-') &&
        !each.name.includes('decision-sets'),
    );

    expect(removing.map((each) => [each.name, each.callsOut])).toEqual([
      ['change-review.remove-reviews-of-deleted-task', true],
      ['change-review.remove-review-comments-of-deleted-task', true],
      ['change-review.remove-stack-checks-of-deleted-task', true],
      ['change-review.remove-question-answers-of-deleted-task', true],
      ['change-review.remove-change-stacks-of-deleted-task', true],
      ['change-review.remove-push-diffs-of-deleted-task', true],
      ['change-review.remove-stack-checks-of-deleted-team', true],
      ['change-review.remove-question-answers-of-deleted-team', true],
      ['change-review.remove-change-stacks-of-deleted-team', true],
    ]);
  });

  it('changes the runners in the runners context apart from the delivery transaction', () => {
    const releasing = subscribers.filter((each) =>
      each.name.startsWith('change-review.release-'),
    );

    expect(releasing.map((each) => [each.name, each.callsOut])).toEqual([
      ['change-review.release-runner-of-checked-stack', true],
      ['change-review.release-runner-of-deleted-check', true],
      ['change-review.release-runner-of-lapsed-check', true],
      ['change-review.release-runner-of-push-diff', true],
      ['change-review.release-reserved-runner-of-push-diff', true],
      ['change-review.release-reserved-runner', true],
    ]);
  });

  it('removes the push diffs of a deleted task, releasing their runners', async () => {
    const removePushDiffs = vi.fn(async () => {});
    const subscriber = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({ removePushDiffs }),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({}),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    ).find(
      (each) => each.name === 'change-review.remove-push-diffs-of-deleted-task',
    );

    expect(subscriber?.kinds).toEqual(['work.task-deleted.v1']);
    const deleted: TaskDeletedIntegrationEvent = {
      kind: 'work.task-deleted.v1',
      workspaceId: 'ws_1',
      taskId: 'task_1',
    };
    await subscriber?.handle(deleted, anOutboxRecord());

    expect(removePushDiffs).toHaveBeenCalledWith(TaskId.of('task_1'));
  });

  it('removes the stacks a deleted team owned without a task', async () => {
    const subscriber = subscribers.find(
      (each) =>
        each.name === 'change-review.remove-change-stacks-of-deleted-team',
    );

    const deleted: TeamDeletedIntegrationEvent = {
      kind: 'identity.team-deleted.v1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      key: 'core',
    };
    await subscriber?.handle(deleted, anOutboxRecord());

    expect(removeStacks).toHaveBeenCalledWith(TeamId.of('team_1'));
  });
});

describe('change review receiving a kept turn', () => {
  const subscribersWith = (signalling: Partial<SignalReviewing>) =>
    changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>(signalling),
      partial<StackCheckReactions>({}),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({}),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({}),
    );

  it('signals the review again once a kept run resumes', async () => {
    const signalRun = vi.fn(async (_run: RunId) => {});
    const subscriber = subscribersWith({ signalRun }).find(
      (each) => each.name === 'change-review.signal-review-resumed',
    );
    const resumed: RunResumedIntegrationEvent = {
      kind: 'runs.run-resumed.v1',
      runId: 'run_1',
      workspaceId: 'ws_1',
    };

    await subscriber?.handle(resumed, anOutboxRecord());

    expect(subscriber?.kinds).toEqual(['runs.run-resumed.v1']);
    expect(subscriber?.callsOut).toBe(true);
    expect(signalRun).toHaveBeenCalledWith(RunId.of('run_1'));
  });

  it('signals the review ended while the run waits for its person', async () => {
    const signal = vi.fn(async (_task: TaskId) => {});
    const subscriber = subscribersWith({ signal }).find(
      (each) => each.name === 'change-review.signal-review-awaited',
    );
    const awaited: TaskTurnAwaitedIntegrationEvent = {
      kind: 'work.task-turn-awaited.v1',
      taskId: 'task_1',
      workspaceId: 'ws_1',
      runId: 'run_1',
      attempt: 2,
      handsOver: true,
    };

    await subscriber?.handle(awaited, anOutboxRecord());

    expect(subscriber?.kinds).toEqual(['work.task-turn-awaited.v1']);
    expect(signal).toHaveBeenCalledWith(TaskId.of('task_1'));
  });
});

describe('change review drafting held stacks', () => {
  const holding = () => {
    const settled = vi.fn(async (_task: TaskId) => {});
    const drafted = vi.fn(async (_stack: ChangeStackId) => {});
    const subscribers = changeReviewSubscribers(
      partial<ChangeStackReactions>({}),
      partial<StickyCommentPosterPort>({}),
      partial<TaskDeletionReactions>({}),
      partial<TeamDeletionReactions>({}),
      partial<ReviewReactions>({}),
      partial<ReceiveReviewComment>({}),
      partial<SignalReviewing>({ signal: async () => {} }),
      partial<StackCheckReactions>({ onCompleted: async () => {} }),
      partial<FollowPullRequests>({}),
      partial<DecisionReactions>({ onPullRequestOpened: async () => {} }),
      partial<ReviewWorkRunnersPort>({}),
      partial<StackPushes>({}),
      partial<WakeSessionWaits>({}),
      partial<HeldStacks>({ settled, drafted }),
    );
    const handled = async <E extends { readonly kind: string }>(event: E) => {
      for (const each of subscribers.filter(
        (subscriber) =>
          subscriber.kinds.includes(event.kind) &&
          /draft-settled-stacks|held-twins/.test(subscriber.name),
      )) {
        await each.handle(event, anOutboxRecord());
      }
    };

    return { handled, settled, drafted };
  };

  it.each([
    'work.task-asked.v1',
    'work.task-finished.v1',
    'work.task-moved.v1',
    'work.task-run-released.v1',
  ])('looks for the stacks to draft on %s', async (kind) => {
    const { handled, settled } = holding();

    await handled({ kind, taskId: 'task_1' });

    expect(settled.mock.calls).toEqual([[TaskId.of('task_1')]]);
  });

  it('looks for the stacks to draft when a stack is held, a run ends, a person is asked, or a pull request opens', async () => {
    const { handled, settled } = holding();

    await handled(
      new ChangeStackHeld(ChangeStackId.of('stack-1'), TaskId.of('task_1')),
    );
    await handled({
      kind: 'work.dispatch-ended.v1',
      runId: 'run_1',
      workspaceId: 'ws_1',
      taskId: 'task_2',
      stationId: null,
      driver: 'line',
      outcome: 'completed',
      failure: null,
      stopped: false,
      handsOver: true,
    } satisfies DispatchEndedIntegrationEvent);
    await handled({
      kind: 'work.dispatch-ended.v1',
      runId: 'run_2',
      workspaceId: 'ws_1',
      taskId: null,
      stationId: null,
      driver: 'line',
      outcome: 'completed',
      failure: null,
      stopped: false,
      handsOver: true,
    } satisfies DispatchEndedIntegrationEvent);
    await handled({
      kind: 'work.task-turn-awaited.v1',
      taskId: 'task_3',
      workspaceId: 'ws_1',
      runId: 'run_3',
      attempt: 1,
      handsOver: true,
    } satisfies TaskTurnAwaitedIntegrationEvent);
    await handled({
      kind: 'work.pull-request-opened.v1',
      taskId: 'task_4',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: 'https://github.com/acme/api/pull/7',
      at: '2026-12-03T10:00:00.000Z',
    } satisfies PullRequestOpenedIntegrationEvent);

    expect(settled.mock.calls.map(([task]) => task.value)).toEqual([
      'task_1',
      'task_2',
      'task_3',
      'task_4',
    ]);
  });

  it('copies a task’s drafted stack to its held twins, and a trial’s to none', async () => {
    const { handled, drafted } = holding();

    await handled(
      new ChangeStackCompleted(
        ChangeStackId.of('stack-1'),
        RunId.of('run_1'),
        TaskId.of('task_1'),
        false,
      ),
    );
    await handled(
      new ChangeStackCompleted(
        ChangeStackId.of('stack-2'),
        RunId.of('run_2'),
        null,
        true,
      ),
    );

    expect(drafted.mock.calls.map(([stack]) => stack.value)).toEqual([
      'stack-1',
    ]);
  });
});
