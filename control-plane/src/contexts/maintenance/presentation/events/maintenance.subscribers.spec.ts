import type { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import type { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import type { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import type { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import type { LearnLessons } from '@maintenance/application/services/learn-lessons.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { maintenanceSubscribers } from '@maintenance/presentation/events/maintenance.subscribers';
import type { LineChangedIntegrationEvent } from '@shared-kernel/application/integration-events/line-changed.integration-event';
import type { ReviewCommentReceivedIntegrationEvent } from '@shared-kernel/application/integration-events/review-comment-received.integration-event';
import type { ReviewSubmittedIntegrationEvent } from '@shared-kernel/application/integration-events/review-submitted.integration-event';
import type { RunUsageRecordedIntegrationEvent } from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const COMMENT: ReviewCommentReceivedIntegrationEvent = {
  kind: 'github.review-comment-received.v1',
  workspaceId: 'ws_1',
  action: 'created',
  pullRequest: 'https://github.com/acme/api/pull/7',
  commentId: 300,
  url: 'https://github.com/acme/api/pull/7#discussion_r300',
  path: 'src/a.ts',
  subject: 'file',
  body: 'Check the timeout for null first',
  inReplyToId: null,
  login: 'grace',
  byBot: false,
  outside: false,
  writtenAt: '2026-11-20T10:00:00.000Z',
  commitId: 'abc1234',
};

const recordingComments = () => {
  const commented = vi.fn(async () => {});
  const subscriber = maintenanceSubscribers(
    partial<RecordCorrections>({ commented }),
    partial<GroupCorrections>({}),
    partial<FollowThrough>({}),
    partial<PatternReactions>({}),
    partial<EraseMaintenance>({}),
    partial<DigestRuns>({}),
    partial<FixProofs>({}),
    partial<LearnLessons>({}),
  ).find(
    (each) => each.name === 'maintenance.record-correction-from-review-comment',
  );

  if (!subscriber) {
    throw new Error('nobody records a review comment');
  }

  return { subscriber, commented };
};

describe('maintenance recording review comments', () => {
  it('records a person’s review comment as a correction', async () => {
    const { subscriber, commented } = recordingComments();

    await subscriber.handle(COMMENT, anOutboxRecord());

    expect(commented).toHaveBeenCalledOnce();
  });

  it('leaves out a review comment a bot wrote', async () => {
    const { subscriber, commented } = recordingComments();

    const byBot: ReviewCommentReceivedIntegrationEvent = {
      ...COMMENT,
      byBot: true,
    };

    await subscriber.handle(byBot, anOutboxRecord());

    expect(commented).not.toHaveBeenCalled();
  });
});

const REVIEW: ReviewSubmittedIntegrationEvent = {
  kind: 'github.review-submitted.v1',
  workspaceId: 'ws_1',
  pullRequest: 'https://github.com/acme/api/pull/7',
  reviewId: 900,
  state: 'changes-requested',
  body: 'The README must list every page and endpoint',
  login: 'grace',
  byBot: false,
  outside: false,
  submittedAt: '2026-11-20T10:00:00.000Z',
  commitId: 'abc1234',
};

const recordingReviews = () => {
  const reviewed = vi.fn(async () => {});
  const subscriber = maintenanceSubscribers(
    partial<RecordCorrections>({ reviewed }),
    partial<GroupCorrections>({}),
    partial<FollowThrough>({}),
    partial<PatternReactions>({}),
    partial<EraseMaintenance>({}),
    partial<DigestRuns>({}),
    partial<FixProofs>({}),
    partial<LearnLessons>({}),
  ).find((each) => each.name === 'maintenance.record-correction-from-review');

  if (!subscriber) {
    throw new Error('nobody records a submitted review');
  }

  return { subscriber, reviewed };
};

describe('maintenance recording submitted reviews', () => {
  it('records what a person wrote in a review', async () => {
    const { subscriber, reviewed } = recordingReviews();

    await subscriber.handle(REVIEW, anOutboxRecord());

    expect(reviewed).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: 'acme/api',
        reviewId: 900,
        body: REVIEW.body,
        approves: false,
        outside: false,
        at: new Date('2026-11-20T10:00:00.000Z'),
      }),
    );
  });

  it('says when the review approves the change', async () => {
    const { subscriber, reviewed } = recordingReviews();

    const approval: ReviewSubmittedIntegrationEvent = {
      ...REVIEW,
      state: 'approved',
      body: 'Looks good.',
    };

    await subscriber.handle(approval, anOutboxRecord());

    expect(reviewed).toHaveBeenCalledWith(
      expect.objectContaining({ approves: true }),
    );
  });

  it('leaves out a review a bot submitted', async () => {
    const { subscriber, reviewed } = recordingReviews();

    const byBot: ReviewSubmittedIntegrationEvent = { ...REVIEW, byBot: true };

    await subscriber.handle(byBot, anOutboxRecord());

    expect(reviewed).not.toHaveBeenCalled();
  });
});

const LINE: LineChangedIntegrationEvent = {
  kind: 'lines.line-changed.v1',
  lineId: 'line_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  version: 3,
  lineKey: 'default',
  lineName: 'Default',
  deleted: true,
  stations: [],
  stationIds: [],
  sourceCommit: null,
};

const erasingLines = () => {
  const lineDeleted = vi.fn(async () => {});
  const subscriber = maintenanceSubscribers(
    partial<RecordCorrections>({}),
    partial<GroupCorrections>({}),
    partial<FollowThrough>({}),
    partial<PatternReactions>({}),
    partial<EraseMaintenance>({ lineDeleted }),
    partial<DigestRuns>({}),
    partial<FixProofs>({}),
    partial<LearnLessons>({}),
  ).find(
    (each) => each.name === 'maintenance.erase-maintenance-of-deleted-line',
  );

  if (!subscriber) {
    throw new Error('nobody erases the maintenance of a deleted line');
  }

  return { subscriber, lineDeleted };
};

describe('maintenance erasing a deleted line', () => {
  it('erases the maintenance of a line that was deleted', async () => {
    const { subscriber, lineDeleted } = erasingLines();

    await subscriber.handle(LINE, anOutboxRecord());

    expect(lineDeleted).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'line_1' }),
    );
  });

  it('keeps the maintenance of a line that only changed', async () => {
    const { subscriber, lineDeleted } = erasingLines();

    const changed: LineChangedIntegrationEvent = { ...LINE, deleted: false };

    await subscriber.handle(changed, anOutboxRecord());

    expect(lineDeleted).not.toHaveBeenCalled();
  });
});

const fillingLines = () => {
  const onLineChanged = vi.fn(async () => {});
  const subscriber = maintenanceSubscribers(
    partial<RecordCorrections>({}),
    partial<GroupCorrections>({}),
    partial<FollowThrough>({}),
    partial<PatternReactions>({ onLineChanged }),
    partial<EraseMaintenance>({}),
    partial<DigestRuns>({}),
    partial<FixProofs>({}),
    partial<LearnLessons>({}),
  ).find((each) => each.name === 'maintenance.fill-slots-of-changed-line');

  if (!subscriber) {
    throw new Error('nobody fills the slots of a changed line');
  }

  return { subscriber, onLineChanged };
};

describe('maintenance filling the slots of a changed line', () => {
  it('fills the slots of a line that changed', async () => {
    const { subscriber, onLineChanged } = fillingLines();

    const changed: LineChangedIntegrationEvent = { ...LINE, deleted: false };

    await subscriber.handle(changed, anOutboxRecord());

    expect(onLineChanged).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'line_1' }),
    );
  });

  it('fills nothing on a deleted line', async () => {
    const { subscriber, onLineChanged } = fillingLines();

    await subscriber.handle(LINE, anOutboxRecord());

    expect(onLineChanged).not.toHaveBeenCalled();
  });
});

const RECORDED: RunUsageRecordedIntegrationEvent = {
  kind: 'runs.run-usage-recorded.v2',
  runId: 'run_1',
  workspaceId: 'ws_1',
  requester: {
    owner: 'work',
    kind: 'task',
    id: 'task_1',
    token: '1',
    team: 'team_1',
  },
  listed: true,
  attempt: 2,
  usage: { known: false, reason: 'journal-unreadable' },
};

describe('maintenance digesting runs', () => {
  it('digests a run once its usage is recorded', async () => {
    const usageRecorded = vi.fn(async () => {});
    const subscriber = maintenanceSubscribers(
      partial<RecordCorrections>({}),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({}),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({ usageRecorded }),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
    ).find((each) => each.name === 'maintenance.digest-run-of-recorded-usage');

    if (!subscriber) {
      throw new Error('nobody digests a run');
    }

    await subscriber.handle(RECORDED, anOutboxRecord());

    expect(usageRecorded).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'run_1' }),
      RECORDED.attempt,
    );
  });
});
