import type { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import type { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import type { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import type { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import type { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import type { LearnLessons } from '@maintenance/application/services/learn-lessons.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import { CorrectionCausedOutside } from '@maintenance/domain/events/correction-caused-outside.event';
import { CorrectionFoundNoFault } from '@maintenance/domain/events/correction-found-no-fault.event';
import { CorrectionRestored } from '@maintenance/domain/events/correction-restored.event';
import { CorrectionRetracted } from '@maintenance/domain/events/correction-retracted.event';
import { PatternSlotFreed } from '@maintenance/domain/events/pattern-slot-freed.event';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { maintenanceSubscribers } from '@maintenance/presentation/events/maintenance.subscribers';
import {
  CONFIG_PULL_REQUEST_SETTLED,
  type ConfigPullRequestSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/config-pull-request-settled.integration-event';
import type { LineChangedIntegrationEvent } from '@shared-kernel/application/integration-events/line-changed.integration-event';
import {
  REPLAY_LET_GO_OF_SET,
  type ReplayLetGoOfSetIntegrationEvent,
} from '@shared-kernel/application/integration-events/replay-let-go-of-set.integration-event';
import type { ReviewCommentReceivedIntegrationEvent } from '@shared-kernel/application/integration-events/review-comment-received.integration-event';
import type { ReviewDismissedIntegrationEvent } from '@shared-kernel/application/integration-events/review-dismissed.integration-event';
import type { ReviewSubmittedIntegrationEvent } from '@shared-kernel/application/integration-events/review-submitted.integration-event';
import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { RunUsageRecordedIntegrationEvent } from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  SEARCH_SETTLED,
  type SearchSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/search-settled.integration-event';
import {
  SEARCH_TERMS_CHANGED,
  type SearchTermsChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/search-terms-changed.integration-event';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import {
  TASK_FINISHED,
  type TaskFinishedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-finished.integration-event';
import type { TaskTurnAwaitedIntegrationEvent } from '@shared-kernel/application/integration-events/task-turn-awaited.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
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
  updatedAt: '2026-11-20T10:00:00.000Z',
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
    partial<UsageDetectionSchedules>({}),
    partial<CorrectionRetractions>({}),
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
  const reviewRecorded = vi.fn(async () => {});
  const subscriber = maintenanceSubscribers(
    partial<RecordCorrections>({ reviewed }),
    partial<GroupCorrections>({}),
    partial<FollowThrough>({}),
    partial<PatternReactions>({}),
    partial<EraseMaintenance>({}),
    partial<DigestRuns>({}),
    partial<FixProofs>({}),
    partial<LearnLessons>({}),
    partial<UsageDetectionSchedules>({}),
    partial<CorrectionRetractions>({ reviewRecorded }),
  ).find((each) => each.name === 'maintenance.record-correction-from-review');

  if (!subscriber) {
    throw new Error('nobody records a submitted review');
  }

  return { subscriber, reviewed, reviewRecorded };
};

describe('maintenance recording submitted reviews', () => {
  it('retracts the recorded correction when the review was dismissed before it was recorded (R11-P3-23)', async () => {
    const { subscriber, reviewed, reviewRecorded } = recordingReviews();

    await subscriber.handle(REVIEW, anOutboxRecord());

    expect(reviewRecorded).toHaveBeenCalledWith(
      expect.objectContaining({ value: REVIEW.workspaceId }),
      REVIEW.pullRequest,
      900,
    );
    expect(reviewed.mock.invocationCallOrder[0]).toBeLessThan(
      reviewRecorded.mock.invocationCallOrder[0] ?? 0,
    );
  });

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
    partial<UsageDetectionSchedules>({}),
    partial<CorrectionRetractions>({}),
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

const STOPPING = new AbortController().signal;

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
    partial<UsageDetectionSchedules>({}),
    partial<CorrectionRetractions>({}),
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

    await subscriber.handle(changed, anOutboxRecord(), STOPPING);

    expect(onLineChanged).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'line_1' }),
      STOPPING,
    );
  });

  it('fills nothing on a deleted line', async () => {
    const { subscriber, onLineChanged } = fillingLines();

    await subscriber.handle(LINE, anOutboxRecord());

    expect(onLineChanged).not.toHaveBeenCalled();
  });
});

describe('maintenance at a station whose replay set a replay let go of (DOP-46)', () => {
  it('asks again for the searches the station refused', async () => {
    const onReplayLetGoOfSet = vi.fn(async () => {});
    const subscriber = maintenanceSubscribers(
      partial<RecordCorrections>({}),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({ onReplayLetGoOfSet }),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({}),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>({}),
    ).find((each) => each.name === 'maintenance.ask-again-at-released-station');
    const released: ReplayLetGoOfSetIntegrationEvent = {
      kind: REPLAY_LET_GO_OF_SET,
      workspaceId: 'ws_1',
      lineId: 'line_1',
      stationId: 'station_1',
    };

    await subscriber?.handle(released, anOutboxRecord(), STOPPING);

    expect(onReplayLetGoOfSet).toHaveBeenCalledWith(
      LineId.of('line_1'),
      StationId.of('station_1'),
      STOPPING,
    );
  });
});

describe('maintenance after a search or its config pull request settles (R11 row 4)', () => {
  const reacting = () => {
    const onSearchTermsChanged = vi.fn(async () => {});
    const subscribers = maintenanceSubscribers(
      partial<RecordCorrections>({}),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({ onSearchTermsChanged }),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({}),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>({}),
    );

    return { subscribers, onSearchTermsChanged };
  };

  it('asks again for the searches stations of the workspace refused', async () => {
    const { subscribers, onSearchTermsChanged } = reacting();
    const settled: SearchSettledIntegrationEvent = {
      kind: SEARCH_SETTLED,
      searchId: 'search_1',
      workspaceId: 'ws_1',
    };
    const pullRequest: ConfigPullRequestSettledIntegrationEvent = {
      kind: CONFIG_PULL_REQUEST_SETTLED,
      pullRequestId: 'cpr_1',
      workspaceId: 'ws_1',
    };

    await subscribers
      .find(
        (each) =>
          each.name === 'maintenance.ask-again-after-search-terms-changed',
      )
      ?.handle(settled, anOutboxRecord(), STOPPING);
    await subscribers
      .find(
        (each) =>
          each.name === 'maintenance.ask-again-after-search-terms-changed',
      )
      ?.handle(pullRequest, anOutboxRecord(), STOPPING);

    expect(onSearchTermsChanged.mock.calls).toEqual([
      [{ workspaceId: WorkspaceId.of('ws_1') }, STOPPING],
      [{ workspaceId: WorkspaceId.of('ws_1') }, STOPPING],
    ]);
  });

  it('asks again where a calibration was read, or a month committed or freed (R11-P3-27)', async () => {
    const { subscribers, onSearchTermsChanged } = reacting();
    const changed = subscribers.find(
      (each) =>
        each.name === 'maintenance.ask-again-after-search-terms-changed',
    );
    const terms = (
      lineId: string | null,
      stationId: string | null,
    ): SearchTermsChangedIntegrationEvent => ({
      kind: SEARCH_TERMS_CHANGED,
      workspaceId: 'ws_1',
      lineId,
      stationId,
    });

    await changed?.handle(
      terms('line_1', 'station_1'),
      anOutboxRecord(),
      STOPPING,
    );
    await changed?.handle(terms('line_1', null), anOutboxRecord(), STOPPING);
    await changed?.handle(terms(null, null), anOutboxRecord(), STOPPING);

    expect(onSearchTermsChanged.mock.calls).toEqual([
      [
        { lineId: LineId.of('line_1'), stationId: StationId.of('station_1') },
        STOPPING,
      ],
      [{ lineId: LineId.of('line_1'), stationId: null }, STOPPING],
      [{ workspaceId: WorkspaceId.of('ws_1') }, STOPPING],
    ]);
  });
});

describe('maintenance filling freed slots', () => {
  it('fills the slots of the pattern’s line, and tells the filing of a stop', async () => {
    const onSlotsMayFill = vi.fn(async () => {});
    const subscriber = maintenanceSubscribers(
      partial<RecordCorrections>({}),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({ onSlotsMayFill }),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({}),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>({}),
    ).find(
      (each) =>
        each.name === 'maintenance.file-waiting-patterns-into-free-slots',
    );
    const freed = new PatternSlotFreed(
      PatternId.of('pattern_1'),
      LineId.of('line_1'),
    );

    await subscriber?.handle(freed, anOutboxRecord(), STOPPING);

    expect(onSlotsMayFill).toHaveBeenCalledWith(freed, STOPPING);
  });
});

describe('maintenance after a correction is retracted or restored (R11-P3-26)', () => {
  const of = [
    CorrectionId.of('corr_1'),
    WorkspaceId.of('ws_1'),
    LineId.of('line_1'),
    StationId.of('station_build'),
    RunId.of('run_1'),
  ] as const;
  const subscriberNamed = (
    name: string,
    retractions: Partial<CorrectionRetractions>,
  ) =>
    maintenanceSubscribers(
      partial<RecordCorrections>({}),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({}),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({}),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>(retractions),
    ).find((each) => each.name === name);
  const handledByEach = async (
    subscriber: ReturnType<typeof subscriberNamed>,
  ) => {
    await subscriber?.handle(new CorrectionRetracted(...of), anOutboxRecord());
    await subscriber?.handle(new CorrectionRestored(...of), anOutboxRecord());
    await subscriber?.handle(
      new CorrectionCausedOutside(...of),
      anOutboxRecord(),
    );
  };

  it('has the station’s calibrations read again either way, when a cause outside the run is found, and when grouping found no mistake (R11-P3-34, R11-P3-49 follow-up)', async () => {
    const calibrationsReread = vi.fn(
      async (_station: StationId, _correction: CorrectionId) => {},
    );
    const subscriber = subscriberNamed(
      'maintenance.reread-calibrations-after-correction-retracted',
      { calibrationsReread },
    );

    await handledByEach(subscriber);
    await subscriber?.handle(
      new CorrectionFoundNoFault(...of),
      anOutboxRecord(),
    );

    expect(calibrationsReread.mock.calls).toEqual(
      Array.from({ length: 4 }, () => [
        StationId.of('station_build'),
        CorrectionId.of('corr_1'),
      ]),
    );
  });

  it('has Insights judge the run again, as its own reaction (R11-P3-34)', async () => {
    const runJudgedAgain = vi.fn(async (_run: RunId) => {});

    await handledByEach(
      subscriberNamed(
        'maintenance.judge-run-again-after-send-back-cause-changed',
        { runJudgedAgain },
      ),
    );

    expect(runJudgedAgain.mock.calls).toEqual([
      [RunId.of('run_1')],
      [RunId.of('run_1')],
      [RunId.of('run_1')],
    ]);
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
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>({}),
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

const subscriberOf = (
  name: string,
  over: {
    recording?: Partial<RecordCorrections>;
    following?: Partial<FollowThrough>;
    detecting?: Partial<UsageDetectionSchedules>;
  },
) => {
  const subscriber = maintenanceSubscribers(
    partial<RecordCorrections>(over.recording ?? {}),
    partial<GroupCorrections>({}),
    partial<FollowThrough>(over.following ?? {}),
    partial<PatternReactions>({}),
    partial<EraseMaintenance>({}),
    partial<DigestRuns>({}),
    partial<FixProofs>({}),
    partial<LearnLessons>({}),
    partial<UsageDetectionSchedules>(over.detecting ?? {}),
    partial<CorrectionRetractions>({}),
  ).find((each) => each.name === name);

  if (!subscriber) {
    throw new Error(`no subscriber ${name}`);
  }

  return subscriber;
};

describe('maintenance when a person refuses a tool call of a task', () => {
  it('moves no pattern when a person refuses a tool call of its task', async () => {
    const actedOn = vi.fn(async () => {});
    const refused: TaskActedOnIntegrationEvent = {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_build',
      action: 'dismissed',
      by: 'user_1',
      afterRunId: 'run_1',
      at: '2026-11-01T09:00:00.000Z',
      tool: 'push',
      server: 'git',
    };
    // Any service but the one that records corrections fails when it is called.
    const hearing = maintenanceSubscribers(
      partial<RecordCorrections>({ actedOn }),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({}),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({}),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>({}),
    ).filter((each) => each.kinds.includes(TASK_ACTED_ON));

    for (const each of hearing) {
      await each.handle(refused, anOutboxRecord());
    }

    expect(actedOn).toHaveBeenCalledOnce();
  });
});

describe('maintenance detecting usage patterns of digested runs', () => {
  it('has the digest detectors look at the line of a run whose usage is recorded', async () => {
    const digested = vi.fn(async () => {});

    await subscriberOf('maintenance.detect-usage-patterns-of-digested-run', {
      detecting: { digested },
    }).handle(RECORDED, anOutboxRecord());

    expect(digested).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'run_1' }),
      RECORDED.attempt,
    );
  });
});

const FINISHED: TaskFinishedIntegrationEvent = {
  kind: TASK_FINISHED,
  taskId: 'task_1',
  workspaceId: 'ws_1',
  stationId: 'station_1',
  at: '2026-12-03T15:20:00.000Z',
};

describe('maintenance sorting the corrections of a finished task', () => {
  it('has them sorted when the task finishes', async () => {
    const finished = vi.fn(async () => {});

    await subscriberOf('maintenance.sort-corrections-of-finished-task', {
      recording: { finished },
    }).handle(FINISHED, anOutboxRecord());

    expect(finished).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ value: 'task_1' }),
    );
  });
});

const ENDED: RunEndedIntegrationEvent = {
  kind: 'runs.run-ended.v1',
  runId: 'run_1',
  workspaceId: 'ws_1',
  requester: {
    owner: 'work',
    kind: 'task',
    id: 'task_1',
    token: '1',
    team: 'team_1',
  },
  attempt: 1,
  endedBy: 'turn',
  outcome: 'completed',
  failure: null,
  exitCode: 0,
  message: null,
  githubUnanswered: false,
  stopped: false,
  started: true,
  askedAPerson: true,
  handsOver: true,
  reported: true,
  report: {
    next: 'review',
    note: 'Fixed by #172 already.',
    suggest: 'done',
    files: [],
  },
  session: null,
  claimedBy: null,
  expiredLeases: 0,
  endedAt: '2026-12-03T15:20:00.000Z',
};

describe('maintenance freeing the slot of a handed-back task', () => {
  const handing = () => {
    const handedBack = vi.fn(async (_input: object) => {});
    const subscriber = subscriberOf(
      'maintenance.free-slot-of-handed-back-task',
      { following: { handedBack } },
    );

    return { handedBack, subscriber };
  };

  it('follows a task run that hands its task to a person, with what the agent suggests and why', async () => {
    const { handedBack, subscriber } = handing();

    await subscriber.handle(ENDED, anOutboxRecord());

    expect(handedBack).toHaveBeenCalledOnce();
    expect(handedBack.mock.calls[0]?.[0]).toMatchObject({
      taskId: { value: 'task_1' },
      suggest: 'done',
      note: 'Fixed by #172 already.',
    });
  });

  it('leaves a run that passes its task on, a run that failed, and a run of something else than a task', async () => {
    const { handedBack, subscriber } = handing();
    const report = ENDED.report ?? null;

    for (const event of [
      { ...ENDED, report: report && { ...report, next: 'code-review' } },
      { ...ENDED, outcome: 'failed' as const },
      { ...ENDED, requester: { ...ENDED.requester, kind: 'chat' } },
      { ...ENDED, report: null },
    ]) {
      await subscriber.handle(event, anOutboxRecord());
    }

    expect(handedBack).not.toHaveBeenCalled();
  });
});

describe('maintenance following a task put to a person (DOP-37)', () => {
  const AWAITED: TaskTurnAwaitedIntegrationEvent = {
    kind: 'work.task-turn-awaited.v1',
    taskId: 'task_1',
    workspaceId: 'ws_1',
    runId: 'run_1',
    attempt: 2,
    handsOver: true,
  };

  const awaiting = () => {
    const turnAwaited = vi.fn(async (_taskId: object) => {});
    const subscriber = subscriberOf(
      'maintenance.free-slot-of-task-put-to-a-person',
      { following: { turnAwaited } },
    );

    return { turnAwaited, subscriber };
  };

  it('follows a task whose line run waits for a person after its handover', async () => {
    const { turnAwaited, subscriber } = awaiting();

    await subscriber.handle(AWAITED, anOutboxRecord());

    expect(turnAwaited).toHaveBeenCalledOnce();
    expect(turnAwaited.mock.calls[0]?.[0]).toMatchObject({ value: 'task_1' });
  });

  it('leaves a run a person drives', async () => {
    const { turnAwaited, subscriber } = awaiting();

    const driven: TaskTurnAwaitedIntegrationEvent = {
      ...AWAITED,
      handsOver: false,
    };

    await subscriber.handle(driven, anOutboxRecord());

    expect(turnAwaited).not.toHaveBeenCalled();
  });
});

describe('maintenance following a closed pull request', () => {
  it('follows it outside a transaction, since it reads the fix’s files from GitHub', () => {
    const following = maintenanceSubscribers(
      partial<RecordCorrections>({}),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({}),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({}),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>({}),
    ).find(
      (each) =>
        each.name === 'maintenance.follow-through-on-closed-pull-request',
    );

    expect(following?.callsOut).toBe(true);
  });
});

describe('maintenance retracting the correction of a dismissed review (R11-P3-23)', () => {
  it('retracts the correction the review recorded, in the review’s workspace', async () => {
    const reviewDismissed = vi.fn(async () => {});
    const subscriber = maintenanceSubscribers(
      partial<RecordCorrections>({}),
      partial<GroupCorrections>({}),
      partial<FollowThrough>({}),
      partial<PatternReactions>({}),
      partial<EraseMaintenance>({}),
      partial<DigestRuns>({}),
      partial<FixProofs>({}),
      partial<LearnLessons>({}),
      partial<UsageDetectionSchedules>({}),
      partial<CorrectionRetractions>({ reviewDismissed }),
    ).find(
      (each) =>
        each.name === 'maintenance.retract-correction-of-dismissed-review',
    );

    const dismissal: ReviewDismissedIntegrationEvent = {
      kind: 'github.review-dismissed.v1',
      workspaceId: 'ws_1',
      pullRequest: 'https://github.com/acme/api/pull/720',
      reviewId: 6306287818,
    };

    await subscriber?.handle(dismissal, anOutboxRecord());

    expect(reviewDismissed).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      6306287818,
    );
  });
});
