import { StationAlertStatesInMemory } from '@insights/alerts.fake-spec';
import { chatsInMemory } from '@insights/application/ports/chats.fake-spec';
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import type { SettledSession } from '@insights/application/ports/session-outcomes';
import type { EndedRun } from '@insights/application/ports/work.port';
import { AlertInbox } from '@insights/application/services/alert-inbox.service';
import { DeleteInsights } from '@insights/application/services/delete-insights.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordAskingRun } from '@insights/application/services/record-asking-run.service';
import { RecordChangeChecks } from '@insights/application/services/record-change-checks.service';
import { RecordChangeShape } from '@insights/application/services/record-change-shape.service';
import { RecordChatSpend } from '@insights/application/services/record-chat-spend.service';
import { RecordChat } from '@insights/application/services/record-chat.service';
import { RecordJudgeScore } from '@insights/application/services/record-judge-score.service';
import { RecordPullRequests } from '@insights/application/services/record-pull-requests.service';
import { RecordRunAction } from '@insights/application/services/record-run-action.service';
import { RecordRunEnding } from '@insights/application/services/record-run-ending.service';
import { RecordRunMemories } from '@insights/application/services/record-run-memories.service';
import { RecordRunUsageSummary } from '@insights/application/services/record-run-usage-summary.service';
import { RecordStationPass } from '@insights/application/services/record-station-pass.service';
import { RecordSupersededRun } from '@insights/application/services/record-superseded-run.service';
import { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import { RecordTaskFailure } from '@insights/application/services/record-task-failure.service';
import { RequestJudging } from '@insights/application/services/request-judging.service';
import { WatchStations } from '@insights/application/services/watch-stations.service';
import type { WorkJudgings } from '@insights/application/services/work-judgings.service';
import { PullRequestRecord } from '@insights/domain/aggregates/pull-request-record.aggregate';
import { RunJudged } from '@insights/domain/events/run-judged.event';
import { RunRecordEnded } from '@insights/domain/events/run-record-ended.event';
import { AlertRule } from '@insights/domain/value-objects/alert-rule.vo';
import { MeteredSpend } from '@insights/domain/value-objects/metered-spend.vo';
import { SeenEvidence } from '@insights/domain/value-objects/seen-evidence.vo';
import {
  TaskFailuresInMemory,
  TaskActionsInMemory,
} from '@insights/insights.fake-spec';
import {
  ClaimsRevisionsInMemory,
  ClaimsSourcesInMemory,
  JudgeDisagreementsInMemory,
} from '@insights/judge-repair.fake-spec';
import {
  JudgingsInMemory,
  judgeScore,
  queuedJudging,
  RUBRIC_VERSION,
  reasonOf,
  ScoresInMemory,
} from '@insights/judging.fake-spec';
import { insightsSubscribers } from '@insights/presentation/events/insights.subscribers';
import {
  PullRequestRecordsInMemory,
  TaskChangeShapesInMemory,
} from '@insights/pull-requests.fake-spec';
import {
  endedRecord,
  FIRST_CONFIG,
  inTransaction,
  RunRecordsInMemory,
  SET_UP,
  StationFactsInMemory,
} from '@insights/runs.fake-spec';
import { CHANGE_CHECKED } from '@shared-kernel/application/integration-events/change-checked.integration-event';
import { CHANGE_STACK_READY } from '@shared-kernel/application/integration-events/change-stack-ready.integration-event';
import { CHAT_STARTED } from '@shared-kernel/application/integration-events/chat-started.integration-event';
import { DISPATCH_BRIEFED } from '@shared-kernel/application/integration-events/dispatch-briefed.integration-event';
import { DISPATCH_ENDED } from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import { DISPATCH_SUPERSEDED } from '@shared-kernel/application/integration-events/dispatch-superseded.integration-event';
import { LINE_CHANGED } from '@shared-kernel/application/integration-events/line-changed.integration-event';
import { MEMORIES_USED } from '@shared-kernel/application/integration-events/memories-used.integration-event';
import { PULL_REQUEST_OPENED } from '@shared-kernel/application/integration-events/pull-request-opened.integration-event';
import { PULL_REQUEST_PURGED } from '@shared-kernel/application/integration-events/pull-request-purged.integration-event';
import { PULL_REQUEST_REVIEW_TAKEN } from '@shared-kernel/application/integration-events/pull-request-review-taken.integration-event';
import { PULL_REQUEST_UPDATED } from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import { RUN_USAGE_RECORDED } from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import { TASK_ACTED_ON } from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import { TASK_ASKED } from '@shared-kernel/application/integration-events/task-asked.integration-event';
import { TASK_DELETED } from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import { TASK_FAILED } from '@shared-kernel/application/integration-events/task-failed.integration-event';
import { TASK_OPENED } from '@shared-kernel/application/integration-events/task-opened.integration-event';
import { TASK_PASSED } from '@shared-kernel/application/integration-events/task-passed.integration-event';
import { TEAM_DELETED } from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import { WORKSPACE_DELETED } from '@shared-kernel/application/integration-events/workspace-deleted.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LatencyHistogram } from '@shared-kernel/domain/value-objects/latency-histogram.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const PULL = 'https://github.com/acme/api/pull/3';

const ENDED: EndedRun = {
  runId: RunId.of('run_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
  taskId: TaskId.of('task_1'),
  fingerprint: FIRST_CONFIG,
  runNumber: 1,
  ...SET_UP,
  endedAt: new Date('2026-09-30T10:00:00.000Z'),
};

const HELD = RunId.of('run_held');

const WORK = {
  unfinishedRuns: async () => [],
  traced: async () => ({ tasks: [], stations: [], outputs: new Map() }),
  taskRunOf: async (runId: RunId) =>
    runId.equals(ENDED.runId) || runId.equals(HELD)
      ? {
          runId,
          workspaceId: ENDED.workspaceId,
          taskId: ENDED.taskId,
          teamId: ENDED.teamId,
        }
      : null,
  chatRunOf: async (runId: RunId) =>
    runId.value === 'run_chat'
      ? {
          runId,
          workspaceId: ENDED.workspaceId,
          teamId: ENDED.teamId,
          chatId: 'chat_1',
          harness: 'claude-code',
          model: 'opus',
          repositories: ['acme/api'],
        }
      : null,
  endedRun: async (runId: RunId) => (runId.equals(ENDED.runId) ? ENDED : null),
  configsInOrder: async () => [],
};

const CLOCK = {
  now: () => new Date('2026-09-30T10:05:00.000Z'),
  sleep: async () => {},
};

const subscribed = (alerts: readonly AlertRule[] | null = null) => {
  const records = new RunRecordsInMemory();
  const alertStates = new StationAlertStatesInMemory();
  const alerted: string[] = [];
  let alertsNow = alerts;
  const lines = {
    teamRepositories: async () => [],
    alertsAt: async () => alertsNow,
  };
  const judgings = new JudgingsInMemory();
  const scores = new ScoresInMemory();
  const taskActions = new TaskActionsInMemory();
  const failures = new TaskFailuresInMemory();
  const chats = chatsInMemory();
  const pullRequests = new PullRequestRecordsInMemory();
  const shapes = new TaskChangeShapesInMemory();
  const deletions = deletionsInMemory();
  let next = 0;
  const settled: SettledSession[] = [];
  const subscribers = insightsSubscribers({
    waking: partial<WorkJudgings>({
      sessionSettled: async (session: SettledSession) => {
        settled.push(session);
      },
    }),
    ending: new RecordRunEnding(
      WORK,
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    superseding: new RecordSupersededRun(
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    checking: new RecordChangeChecks(
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    asking: new RecordAskingRun(
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    acting: new RecordRunAction(
      WORK,
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    deleting: new DeleteInsights(
      {
        records,
        judgings,
        scores,
        taskActions,
        failures,
        shapes,
        pullRequests,
        alertStates,
        chats,
        disagreements: new JudgeDisagreementsInMemory(),
        revisions: new ClaimsRevisionsInMemory(),
        sources: new ClaimsSourcesInMemory(),
      },
      deletions,
      inTransaction,
    ),
    judging: new RequestJudging(
      WORK,
      {
        hasTask: async () => true,
        of: async () => null,
      },
      {
        judgesOnTeam: async () => new Map(),
        judgeAt: async () => ({
          teamId: TeamId.of('team_1'),
          lineId: LineId.of('line_1'),
          rubricVersion: RUBRIC_VERSION,
          claims: ['It retries the upload.'],
          passThreshold: 1,
          sample: 1,
          minAgreement: 0.6,
        }),
      },
      judgings,
      new FactRecorder(deletions),
      inTransaction,
      CLOCK,
    ),
    scoring: new RecordJudgeScore(
      scores,
      new FactRecorder(deletions),
      inTransaction,
      {
        generate: () => {
          next += 1;
          return `score_${next}`;
        },
      },
    ),
    recordingUsage: new RecordRunUsageSummary(
      WORK,
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    remembering: new RecordRunMemories(
      WORK,
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    passing: new RecordStationPass(
      records,
      new FactRecorder(deletions),
      inTransaction,
    ),
    failing: new RecordTaskFailure(
      failures,
      new FactRecorder(deletions),
      inTransaction,
    ),
    recordingTaskActions: new RecordTaskAction(
      taskActions,
      new FactRecorder(deletions),
      inTransaction,
    ),
    chatting: new RecordChat(chats, deletions, inTransaction),
    spendingInChats: new RecordChatSpend(WORK, chats, deletions, inTransaction),
    recording: new RecordPullRequests(
      pullRequests,
      new FactRecorder(deletions),
      inTransaction,
    ),
    shaping: new RecordChangeShape(
      WORK,
      shapes,
      new FactRecorder(deletions),
      inTransaction,
    ),
    watching: new WatchStations(
      lines,
      {
        facts: new StationFactsInMemory(records, { pullRequests }),
        alertStates,
      },
      new FactRecorder(deletions),
      inTransaction,
      {
        generate: () => {
          next += 1;
          return `alert_${next}`;
        },
      },
      CLOCK,
    ),
    alerting: new AlertInbox(
      {
        open: async (taskId, alertId) => {
          alerted.push(`open ${taskId.value} ${alertId.value}`);
        },
        resolve: async (taskId, alertId) => {
          alerted.push(`resolve ${taskId.value} ${alertId.value}`);
        },
      },
      alertStates,
    ),
  });

  const deliver = async <E extends DomainEvent>(name: string, event: E) => {
    const subscriber = subscribers.find((each) => each.name === name);

    if (!subscriber) {
      throw new Error(`no subscriber ${name}`);
    }

    await subscriber.handle(event, anOutboxRecord());
  };

  return {
    records,
    runPullRequest: async (taskId: string) =>
      PullRequestRecord.taskPullRequestsOf(
        await pullRequests.ownedBy([TaskId.of(taskId)]),
      ),
    ownedPullRequest: async (taskId: string) =>
      (await pullRequests.ownedBy([TaskId.of(taskId)]))[0]?.ownedPullRequest ??
      null,
    judgings,
    scores,
    taskActions,
    failures,
    chats,
    pullRequests,
    shapes,
    alertStates,
    alerted,
    alertsNow: (next: readonly AlertRule[] | null) => {
      alertsNow = next;
    },
    subscribers,
    settled,
    deliver,
    record: () => records.of(RunId.of('run_1')),
  };
};

const runEnded = (change: Record<string, unknown> = {}) => ({
  kind: DISPATCH_ENDED,
  runId: 'run_1',
  workspaceId: 'ws_1',
  taskId: 'task_1',
  stationId: 'station_1',
  driver: 'line',
  handsOver: true,
  outcome: 'completed',
  failure: null,
  stopped: false,
  ...change,
});

const recordedEvent = (change: Record<string, unknown> = {}) => ({
  kind: PULL_REQUEST_UPDATED,
  workspaceId: 'ws_1',
  pullRequest: PULL,
  repository: 'acme/api',
  number: 3,
  title: 'Retry failed uploads',
  author: 'ada',
  authorIsBot: false,
  branch: null,
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  openedAt: '2026-09-30T08:00:00.000Z',
  state: 'open',
  closedAt: null,
  updatedAt: '2026-09-30T08:30:00.000Z',
  readyForReviewAt: '2026-09-30T08:00:00.000Z',
  draftPeriods: [],
  reviews: [],
  reviewComments: 0,
  botComments: [],
  threads: [],
  isRevert: false,
  revertedBy: null,
  version: 1,
  ...change,
});

const REQUESTER = {
  owner: 'work',
  kind: 'task',
  id: 'task_1',
  token: '0',
  team: 'team_1',
} as const;

describe('insightsSubscribers', () => {
  it('names every subscriber within the context', () => {
    const { subscribers } = subscribed();

    expect(subscribers.every((each) => each.name.startsWith('insights.'))).toBe(
      true,
    );
    expect(new Set(subscribers.map((each) => each.name)).size).toBe(
      subscribers.length,
    );
  });

  it('wakes the judging that waits on an assist session once the session settles', async () => {
    const subscriber = subscribed();

    await subscriber.deliver(
      'insights.wake-judging-after-assist-session-settled',
      {
        kind: 'assist.session-settled.v1',
        workspaceId: 'ws_1',
        purpose: 'insights.judge',
        key: 'judging:run_1:x:1',
        outcome: 'submitted',
      },
    );

    expect(subscriber.settled).toEqual([
      {
        workspaceId: 'ws_1',
        purpose: 'insights.judge',
        key: 'judging:run_1:x:1',
      },
    ]);
  });

  it('records a run that ended at a station', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-ended-run', runEnded());

    expect(
      (await subscriber.record())?.factWith(null, null, null, null)?.ending,
    ).toBe('completed');
  });

  it('records a run a person stopped as stopped', async () => {
    const subscriber = subscribed();

    await subscriber.deliver(
      'insights.record-ended-run',
      runEnded({ stopped: true }),
    );

    expect(
      (await subscriber.record())?.factWith(null, null, null, null)?.ending,
    ).toBe('stopped');
  });

  it('records nothing for a turn a person drove', async () => {
    const subscriber = subscribed();

    await subscriber.deliver(
      'insights.record-ended-run',
      runEnded({ driver: 'person' }),
    );

    expect(await subscriber.record()).toBeNull();
  });

  it('records nothing for a run at no station', async () => {
    const subscriber = subscribed();

    await subscriber.deliver(
      'insights.record-ended-run',
      runEnded({ stationId: null }),
    );

    expect(await subscriber.record()).toBeNull();
  });

  it('records nothing for a change checked for no task, as a replay’s is', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-checked-change', {
      kind: CHANGE_CHECKED,
      repository: 'api',
      stackStartedAt: '2026-09-30T09:50:00.000Z',
      runId: 'run_1',
      taskId: null,
      workspaceId: 'ws_1',
      passed: true,
    });

    expect(await subscriber.record()).toBeNull();
  });

  it('fills in the checks, the human action and the superseding in any order', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-checked-change', {
      kind: CHANGE_CHECKED,
      repository: 'api',
      stackStartedAt: '2026-09-30T09:50:00.000Z',
      runId: 'run_1',
      taskId: 'task_1',
      workspaceId: 'ws_1',
      passed: true,
      at: '2026-09-30T10:00:00.000Z',
    });
    await subscriber.deliver('insights.record-run-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      action: 'sent-back',
      by: 'user_ada',
      afterRunId: 'run_1',
      at: '2026-09-30T11:00:00.000Z',
      tool: null,
      server: null,
    });
    await subscriber.deliver('insights.record-superseded-run', {
      kind: DISPATCH_SUPERSEDED,
      runId: 'run_1',
      workspaceId: 'ws_1',
      taskId: 'task_1',
    });
    await subscriber.deliver('insights.record-ended-run', runEnded());

    const record = await subscriber.record();
    expect(record?.checks).toBe('passed');
    expect(record?.actions.decidingAction?.kind).toBe('sent-back');
    expect(record?.factWith(null, null, null, null)?.ending).toBe('superseded');
  });

  it('follows the task’s pull request from opened to merged', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: PULL,
      at: '2026-09-30T10:30:00.000Z',
    });
    await subscriber.deliver(
      'insights.record-seen-pull-request',
      recordedEvent({
        state: 'merged',
        closedAt: '2026-09-30T12:00:00.000Z',
        updatedAt: '2026-09-30T12:00:00.000Z',
        version: 2,
      }),
    );

    expect((await subscriber.runPullRequest('task_1'))?.state).toBe('merged');
  });

  it('keeps what a run cost and where it passed its task, received before or after it ended', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-run-usage', {
      kind: RUN_USAGE_RECORDED,
      runId: 'run_1',
      workspaceId: 'ws_1',
      requester: {
        owner: 'work',
        kind: 'task',
        id: 'task_1',
        token: '0',
        team: 'team_1',
      },
      listed: true,
      usage: {
        known: true,
        ms: 60_000,
        steps: 12,
        errors: 1,
        changedLines: 40,
        contextTokens: 40_000,
        contextWindow: 200_000,
        harnessCost: 0.42,
        harnessCurrency: 'USD',
        spentCosts: [{ amount: 0.42, currency: 'USD' }],
        unpricedCalls: 0,
        inputTokens: 1_200,
        outputTokens: 900,
        cacheReadTokens: 80_000,
        cacheWriteTokens: null,
        servers: [
          {
            server: 'linear',
            calls: 2,
            failed: 1,
            latency: LatencyHistogram.timing([300, 900]).counts,
            lastCallFailed: true,
          },
        ],
        skillsRead: ['grafana'],
        metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
      },
    });
    await subscriber.deliver('insights.record-ended-run', runEnded());
    await subscriber.deliver('insights.record-passed-run', {
      kind: TASK_PASSED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      runId: 'run_1',
      from: 'station_1',
      to: 'station_2',
      at: '2026-09-30T10:01:00.000Z',
    });

    const record = await subscriber.record();
    expect(record?.usage?.harnessSpend).toEqual({
      amount: 0.42,
      currency: 'USD',
    });
    expect(record?.usage?.tokens).toEqual({
      input: 1_200,
      output: 900,
      cacheRead: 80_000,
      cacheWrite: null,
    });
    expect(record?.passed?.to.value).toBe('station_2');
    expect(record?.end?.agentConfig.harness).toBe('claude-code');
    expect(
      record?.tools?.servers.find((each) => each.server === 'linear')?.latency,
    ).toEqual(LatencyHistogram.timing([300, 900]));
    expect(record?.tools?.skillsRead.includes('grafana')).toBe(true);
  });

  it('keeps what tools spent on models with the run’s usage', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-run-usage', {
      kind: RUN_USAGE_RECORDED,
      runId: 'run_1',
      workspaceId: 'ws_1',
      requester: REQUESTER,
      listed: true,
      usage: {
        known: true,
        ms: 60_000,
        steps: 12,
        errors: 0,
        changedLines: 40,
        contextTokens: null,
        contextWindow: null,
        harnessCost: 0.42,
        harnessCurrency: 'USD',
        spentCosts: [{ amount: 0.42, currency: 'USD' }],
        unpricedCalls: 0,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        servers: [],
        skillsRead: [],
        metered: {
          calls: 2,
          inputTokens: 300,
          outputTokens: 50,
          cost: { amount: 0.08, currency: 'USD' },
        },
      },
    });

    const record = await subscriber.record();
    expect(record?.usage?.spend).toEqual({ amount: 0.5, currency: 'USD' });
    expect(record?.usage?.metered).toMatchObject({
      calls: 2,
      inputTokens: 300,
      outputTokens: 50,
      cost: { amount: 0.08, currency: 'USD' },
    });
  });

  it('keeps the usage of a run once, however often it is announced, and none that runs could not read', async () => {
    const subscriber = subscribed();
    const usage = (known: boolean, amount: number) =>
      subscriber.deliver('insights.record-run-usage', {
        kind: RUN_USAGE_RECORDED,
        runId: 'run_1',
        workspaceId: 'ws_1',
        requester: REQUESTER,
        listed: true,
        usage: known
          ? {
              known: true,
              ms: 60_000,
              steps: 12,
              errors: 0,
              changedLines: 0,
              contextTokens: null,
              contextWindow: null,
              harnessCost: amount,
              harnessCurrency: 'USD',
              spentCosts: [{ amount, currency: 'USD' }],
              unpricedCalls: 0,
              inputTokens: null,
              outputTokens: null,
              cacheReadTokens: null,
              cacheWriteTokens: null,
              servers: [],
              skillsRead: [],
              metered: {
                calls: 0,
                inputTokens: 0,
                outputTokens: 0,
                cost: null,
              },
            }
          : { known: false, reason: 'journal-unreadable' },
      });

    await usage(false, 0);
    expect((await subscriber.record())?.usage ?? null).toBeNull();

    await usage(true, 0.42);
    await usage(true, 0.9);
    expect((await subscriber.record())?.usage?.spend).toEqual({
      amount: 0.42,
      currency: 'USD',
    });
  });

  it('keeps no cost for a run that worked no task', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-run-usage', {
      kind: RUN_USAGE_RECORDED,
      runId: 'run_chat',
      workspaceId: 'ws_1',
      requester: {
        owner: 'work',
        kind: 'chat',
        id: 'chat_1',
        token: null,
        team: 'team_1',
      },
      listed: true,
      usage: {
        known: true,
        ms: 60_000,
        steps: 12,
        errors: 1,
        changedLines: 0,
        contextTokens: null,
        contextWindow: null,
        harnessCost: 0.42,
        harnessCurrency: 'USD',
        spentCosts: [{ amount: 0.42, currency: 'USD' }],
        unpricedCalls: 0,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        servers: [],
        skillsRead: [],
        metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
      },
    });

    expect(await subscriber.record()).toBeNull();
  });

  it('keeps what a run of an Agent chat cost, once, apart from the runs of tasks', async () => {
    const subscriber = subscribed();
    const measured = {
      known: true,
      ms: 60_000,
      steps: 12,
      errors: 0,
      changedLines: 0,
      contextTokens: null,
      contextWindow: null,
      harnessCost: 0.42,
      harnessCurrency: 'USD',
      spentCosts: [{ amount: 0.42, currency: 'USD' }],
      unpricedCalls: 0,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      servers: [],
      skillsRead: [],
      metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
    };
    const usage = {
      kind: RUN_USAGE_RECORDED,
      runId: 'run_chat',
      workspaceId: 'ws_1',
      requester: {
        owner: 'work',
        kind: 'chat',
        id: 'chat_1',
        token: null,
        team: 'team_1',
      },
      listed: true,
      attempt: 1,
      usage: measured,
    };

    await subscriber.deliver('insights.record-chat-run-spend', {
      ...usage,
      usage: { known: false, reason: 'journal-unreadable' },
    });
    await subscriber.deliver('insights.record-chat-run-spend', usage);
    await subscriber.deliver('insights.record-chat-run-spend', {
      ...usage,
      usage: { ...measured, harnessCost: 9 },
    });
    await subscriber.deliver('insights.record-chat-run-spend', {
      ...usage,
      runId: 'run_1',
    });

    expect([...subscriber.chats.spending.values()]).toEqual([
      {
        runId: RunId.of('run_chat'),
        chatId: 'chat_1',
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        harness: 'claude-code',
        model: 'opus',
        repositories: ['acme/api'],
        harnessSpend: { amount: 0.42, currency: 'USD' },
        metered: MeteredSpend.NONE,
        spentAt: anOutboxRecord().recordedAt,
      },
    ]);
  });

  it('keeps the memories a run used, received before and after it ended', async () => {
    const subscriber = subscribed();
    const used = (via: string, memories: readonly string[]) =>
      subscriber.deliver('insights.record-run-memories', {
        kind: MEMORIES_USED,
        runId: 'run_1',
        workspaceId: 'ws_1',
        taskId: 'task_1',
        via,
        memories,
      });

    await used('briefed', ['mem_1']);
    await subscriber.deliver('insights.record-ended-run', runEnded());
    await used('recalled', ['mem_2']);

    expect((await subscriber.record())?.hasEnded).toBe(true);
    expect((await subscriber.record())?.memories).toMatchObject({
      briefed: ['mem_1'],
      recalled: ['mem_2'],
    });
  });

  it('keeps the memories the cap cut from a run the line drove, and none from one a person drove', async () => {
    const subscriber = subscribed();
    const briefed = (driver: 'line' | 'person') =>
      subscriber.deliver('insights.record-cut-memories', {
        kind: DISPATCH_BRIEFED,
        runId: 'run_1',
        workspaceId: 'ws_1',
        taskId: 'task_1',
        memories: ['mem_1'],
        omitted: ['mem_2'],
        driver,
      });

    await briefed('person');

    expect(await subscriber.record()).toBeNull();

    await briefed('line');

    expect((await subscriber.record())?.memories).toMatchObject({
      briefed: [],
      cut: ['mem_2'],
    });
  });

  it('keeps no memories for a run that worked no task, nor for a channel it does not know', async () => {
    const subscriber = subscribed();
    const used = (taskId: string | null, via: string) =>
      subscriber.deliver('insights.record-run-memories', {
        kind: MEMORIES_USED,
        runId: 'run_1',
        workspaceId: 'ws_1',
        taskId,
        via,
        memories: ['mem_1'],
      });

    await used(null, 'briefed');
    await used('task_1', 'unknown');

    expect(await subscriber.record()).toBeNull();
  });

  it('dates a pull request’s first review by a person, never a bot’s', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: PULL,
      at: '2026-09-30T10:30:00.000Z',
    });
    const reviewed = (id: number, byBot: boolean, submittedAt: string) => ({
      id,
      state: 'commented',
      login: byBot ? 'spotlight[bot]' : 'ada',
      byBot,
      submittedAt,
      dismissed: false,
    });

    await subscriber.deliver(
      'insights.record-seen-pull-request',
      recordedEvent({
        reviews: [
          reviewed(1, true, '2026-09-30T10:40:00.000Z'),
          reviewed(2, false, '2026-09-30T11:00:00.000Z'),
          reviewed(3, false, '2026-09-30T12:00:00.000Z'),
        ],
      }),
    );

    expect(
      (await subscriber.ownedPullRequest('task_1'))?.firstReviewAt,
    ).toEqual(new Date('2026-09-30T11:00:00.000Z'));
  });

  it('keeps every task failure received, once each', async () => {
    const subscriber = subscribed();
    const failed = (occurrences: number, at: string) => ({
      kind: TASK_FAILED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      stationId: 'station_1',
      runId: null,
      source: 'hook:notify',
      code: 'loop',
      occurrences,
      at,
      driver: 'line',
    });

    await subscriber.deliver(
      'insights.record-task-failure',
      failed(1, '2026-09-30T10:00:00.000Z'),
    );
    await subscriber.deliver(
      'insights.record-task-failure',
      failed(2, '2026-09-30T10:01:00.000Z'),
    );
    await subscriber.deliver(
      'insights.record-task-failure',
      failed(2, '2026-09-30T10:01:00.000Z'),
    );

    const failures = await subscriber.failures.of(TaskId.of('task_1'));
    expect(failures?.occurrences.map((each) => each.occurrences)).toEqual([
      1, 2,
    ]);
  });

  it('records that a line run asked a person, before or after the run ended', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-asking-run', {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
      runId: 'run_1',
      driver: 'line',
      runAsked: true,
    });
    await subscriber.deliver('insights.record-ended-run', runEnded());

    const record = await subscriber.record();
    expect(record?.asked).toBe(true);
    expect(record?.factWith(null, null, null, null)?.disposition).toBe('asked');
  });

  it('records no asking run for an ask a person drove, a failure the run reported, or no run made', async () => {
    const subscriber = subscribed();
    const ask = {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
      runAsked: true,
    };

    await subscriber.deliver('insights.record-asking-run', {
      ...ask,
      runId: 'run_1',
      driver: 'person',
    });
    await subscriber.deliver('insights.record-asking-run', {
      ...ask,
      runId: 'run_1',
      driver: 'line',
      runAsked: false,
    });
    await subscriber.deliver('insights.record-asking-run', {
      ...ask,
      runId: null,
      driver: 'line',
    });

    expect(await subscriber.record()).toBeNull();
  });

  it('keeps no ask and no failure of a turn a person drove', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-inbox-ask', {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
      runId: 'run_turn',
      driver: 'person',
      runAsked: true,
    });
    await subscriber.deliver('insights.record-task-failure', {
      kind: TASK_FAILED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      stationId: 'station_1',
      runId: 'run_turn',
      source: 'run',
      code: 'exited',
      occurrences: 1,
      at: '2026-09-30T10:00:00.000Z',
      driver: 'person',
    });

    expect(await subscriber.taskActions.of(TaskId.of('task_1'))).toBeNull();
    expect(await subscriber.failures.of(TaskId.of('task_1'))).toBeNull();
  });

  it('keeps who opened a task, what it asked of people and what they did', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.record-inbox-ask', {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
      driver: 'line',
    });
    await subscriber.deliver('insights.record-task-opening', {
      kind: TASK_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      lineId: 'line_1',
      stationId: 'station_0',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    });
    await subscriber.deliver('insights.record-task-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      action: 'answered',
      by: 'user_bob',
      afterRunId: 'run_1',
      at: '2026-09-30T10:20:00.000Z',
      tool: null,
      server: null,
    });

    const taskActions = await subscriber.taskActions.of(TaskId.of('task_1'));
    expect(taskActions?.opening?.by?.value).toBe('user_ada');
    expect(
      taskActions?.asks.map((each) => [each.stationId.value, each.at]),
    ).toEqual([['station_1', new Date('2026-09-30T10:10:00.000Z')]]);
    expect(
      taskActions?.actions.map((each) => [each.by.value, each.at]),
    ).toEqual([['user_bob', new Date('2026-09-30T10:20:00.000Z')]]);
  });

  it('keeps who started a chat, once', async () => {
    const subscriber = subscribed();
    const started = {
      kind: CHAT_STARTED,
      chatId: 'chat_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    };

    await subscriber.deliver('insights.record-started-chat', started);
    await subscriber.deliver('insights.record-started-chat', started);

    expect(subscriber.chats.stored.size).toBe(1);
  });

  it('deletes the actions and failures of a deleted task, and the chats of a deleted workspace', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.record-inbox-ask', {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
      driver: 'line',
    });
    await subscriber.deliver('insights.record-task-failure', {
      kind: TASK_FAILED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      stationId: 'station_1',
      runId: 'run_1',
      source: 'run',
      code: 'exited',
      occurrences: 1,
      at: '2026-09-30T10:00:00.000Z',
      driver: 'line',
    });
    await subscriber.deliver('insights.record-started-chat', {
      kind: CHAT_STARTED,
      chatId: 'chat_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    });
    const deleted = {
      kind: TASK_DELETED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
    };

    await subscriber.deliver(
      'insights.delete-task-actions-of-deleted-task',
      deleted,
    );
    await subscriber.deliver(
      'insights.delete-failures-of-deleted-task',
      deleted,
    );
    await subscriber.deliver('insights.delete-chats-of-deleted-workspace', {
      kind: WORKSPACE_DELETED,
      workspaceId: 'ws_1',
      slug: 'acme',
    });

    expect(subscriber.taskActions.stored.size).toBe(0);
    expect(subscriber.failures.stored.size).toBe(0);
    expect(subscriber.chats.stored.size).toBe(0);
  });

  it('deletes the runs and pull request of a deleted task', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.record-ended-run', runEnded());
    await subscriber.deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: PULL,
      at: '2026-09-30T10:30:00.000Z',
    });
    const deleted = {
      kind: TASK_DELETED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
    };

    await subscriber.deliver('insights.delete-runs-of-deleted-task', deleted);
    await subscriber.deliver(
      'insights.delete-pull-requests-of-deleted-task',
      deleted,
    );

    expect(await subscriber.record()).toBeNull();
    expect(await subscriber.runPullRequest('task_1')).toBeNull();
  });

  it('deletes the runs of a deleted team', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.record-ended-run', runEnded());

    await subscriber.deliver('insights.delete-runs-of-deleted-team', {
      kind: TEAM_DELETED,
      workspaceId: 'ws_1',
      teamId: 'team_1',
      key: 'core',
    });

    expect(await subscriber.record()).toBeNull();
  });

  it('dates a pull request’s first review even when GitHub’s word is received before the opening', async () => {
    const subscriber = subscribed();
    await subscriber.deliver(
      'insights.record-seen-pull-request',
      recordedEvent({
        reviews: [
          {
            id: 1,
            state: 'approved',
            login: 'ada',
            byBot: false,
            submittedAt: '2026-09-30T11:00:00.000Z',
            dismissed: false,
          },
        ],
      }),
    );

    await subscriber.deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: PULL,
      at: '2026-09-30T10:30:00.000Z',
    });

    expect(
      (await subscriber.ownedPullRequest('task_1'))?.firstReviewAt,
    ).toEqual(new Date('2026-09-30T11:00:00.000Z'));
  });

  it('deletes the failures and pull requests of a deleted team', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.record-task-failure', {
      kind: TASK_FAILED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      stationId: 'station_1',
      runId: null,
      source: 'hook:notify',
      code: 'loop',
      occurrences: 1,
      at: '2026-09-30T10:00:00.000Z',
    });
    await subscriber.deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: PULL,
      at: '2026-09-30T10:30:00.000Z',
    });
    const deletedTeam = {
      kind: TEAM_DELETED,
      workspaceId: 'ws_1',
      teamId: 'team_1',
      key: 'core',
    };

    await subscriber.deliver(
      'insights.delete-failures-of-deleted-team',
      deletedTeam,
    );
    await subscriber.deliver(
      'insights.delete-pull-requests-of-deleted-team',
      deletedTeam,
    );

    expect(subscriber.failures.stored.size).toBe(0);
    expect(await subscriber.runPullRequest('task_1')).toBeNull();
  });

  it('records nothing more of a task received after it was deleted, whichever deletion came first', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.delete-task-actions-of-deleted-task', {
      kind: TASK_DELETED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
    });

    await subscriber.deliver('insights.record-ended-run', runEnded());
    await subscriber.deliver('insights.record-run-usage', {
      kind: RUN_USAGE_RECORDED,
      runId: 'run_1',
      workspaceId: 'ws_1',
      requester: {
        owner: 'work',
        kind: 'task',
        id: 'task_1',
        token: '0',
        team: 'team_1',
      },
      listed: true,
      usage: {
        known: true,
        ms: 60_000,
        steps: 12,
        errors: 1,
        changedLines: 0,
        contextTokens: null,
        contextWindow: null,
        harnessCost: 0.42,
        harnessCurrency: 'USD',
        spentCosts: [{ amount: 0.42, currency: 'USD' }],
        unpricedCalls: 0,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        servers: [],
        skillsRead: [],
        metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
      },
    });
    await subscriber.deliver('insights.record-passed-run', {
      kind: TASK_PASSED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      runId: 'run_2',
      from: 'station_1',
      to: 'station_2',
      at: '2026-09-30T10:01:00.000Z',
    });
    await subscriber.deliver('insights.record-checked-change', {
      kind: CHANGE_CHECKED,
      repository: 'api',
      stackStartedAt: '2026-09-30T09:50:00.000Z',
      runId: 'run_3',
      workspaceId: 'ws_1',
      taskId: 'task_1',
      passed: true,
    });
    await subscriber.deliver('insights.record-superseded-run', {
      kind: DISPATCH_SUPERSEDED,
      runId: 'run_4',
      workspaceId: 'ws_1',
      taskId: 'task_1',
    });
    await subscriber.deliver('insights.record-run-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      action: 'answered',
      by: 'user_bob',
      afterRunId: 'run_5',
      at: '2026-09-30T10:20:00.000Z',
      tool: null,
      server: null,
    });
    await subscriber.deliver('insights.record-inbox-ask', {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
      driver: 'line',
    });
    await subscriber.deliver('insights.record-task-failure', {
      kind: TASK_FAILED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      stationId: 'station_1',
      runId: null,
      source: 'hook:notify',
      code: 'loop',
      occurrences: 1,
      at: '2026-09-30T10:00:00.000Z',
    });
    await subscriber.deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: PULL,
      at: '2026-09-30T10:30:00.000Z',
    });

    expect(subscriber.records.stored.size).toBe(0);
    expect(subscriber.taskActions.stored.size).toBe(0);
    expect(subscriber.failures.stored.size).toBe(0);
    expect(subscriber.pullRequests.stored.size).toBe(0);
  });

  it('records nothing more of a team received after it was deleted, and lets go of what it received before it knew the team', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.record-inbox-ask', {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
      driver: 'line',
    });
    await subscriber.deliver('insights.delete-chats-of-deleted-team', {
      kind: TEAM_DELETED,
      workspaceId: 'ws_1',
      teamId: 'team_1',
      key: 'core',
    });

    await subscriber.deliver('insights.record-ended-run', runEnded());
    await subscriber.deliver('insights.record-started-chat', {
      kind: CHAT_STARTED,
      chatId: 'chat_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    });
    await subscriber.deliver('insights.record-task-opening', {
      kind: TASK_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      lineId: 'line_1',
      stationId: 'station_0',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    });
    await subscriber.deliver('insights.record-task-failure', {
      kind: TASK_FAILED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      stationId: 'station_1',
      runId: null,
      source: 'hook:notify',
      code: 'loop',
      occurrences: 1,
      at: '2026-09-30T10:00:00.000Z',
    });

    expect(subscriber.records.stored.size).toBe(0);
    expect(subscriber.chats.stored.size).toBe(0);
    expect(subscriber.taskActions.stored.size).toBe(0);
    expect(subscriber.failures.stored.size).toBe(0);
  });

  it('records no later ask or action of a task whose team was deleted, whichever came first', async () => {
    const opened = {
      kind: TASK_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      lineId: 'line_1',
      stationId: 'station_0',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    };
    const teamDeleted = {
      kind: TEAM_DELETED,
      workspaceId: 'ws_1',
      teamId: 'team_1',
      key: 'core',
    };
    const asked = {
      kind: TASK_ASKED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      at: '2026-09-30T10:10:00.000Z',
    };
    const acted = {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      stationId: 'station_1',
      action: 'answered',
      by: 'user_bob',
      afterRunId: null,
      at: '2026-09-30T10:20:00.000Z',
      tool: null,
      server: null,
    };
    const openedFirst = subscribed();
    const deletedFirst = subscribed();

    await openedFirst.deliver('insights.record-task-opening', opened);
    await openedFirst.deliver(
      'insights.delete-task-actions-of-deleted-team',
      teamDeleted,
    );
    await openedFirst.deliver('insights.record-inbox-ask', asked);
    await openedFirst.deliver('insights.record-task-action', acted);
    await deletedFirst.deliver(
      'insights.delete-task-actions-of-deleted-team',
      teamDeleted,
    );
    await deletedFirst.deliver('insights.record-inbox-ask', asked);
    await deletedFirst.deliver('insights.record-task-opening', opened);
    await deletedFirst.deliver('insights.record-task-action', acted);

    expect(openedFirst.taskActions.stored.size).toBe(0);
    expect(deletedFirst.taskActions.stored.size).toBe(0);
  });

  it('records nothing more of a workspace received after it was deleted', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.delete-chats-of-deleted-workspace', {
      kind: WORKSPACE_DELETED,
      workspaceId: 'ws_1',
      slug: 'acme',
    });

    await subscriber.deliver('insights.record-ended-run', runEnded());
    await subscriber.deliver('insights.record-started-chat', {
      kind: CHAT_STARTED,
      chatId: 'chat_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    });
    await subscriber.deliver('insights.record-task-opening', {
      kind: TASK_OPENED,
      taskId: 'task_2',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      lineId: 'line_1',
      stationId: 'station_0',
      by: 'user_ada',
      at: '2026-09-30T09:00:00.000Z',
    });
    await subscriber.deliver(
      'insights.record-seen-pull-request',
      recordedEvent(),
    );

    expect(subscriber.records.stored.size).toBe(0);
    expect(subscriber.chats.stored.size).toBe(0);
    expect(subscriber.taskActions.stored.size).toBe(0);
    expect(subscriber.pullRequests.stored.size).toBe(0);
  });

  it('deletes everything of a deleted workspace', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.record-ended-run', runEnded());
    await subscriber.deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      url: PULL,
      at: '2026-09-30T10:30:00.000Z',
    });
    const deletedWorkspace = {
      kind: WORKSPACE_DELETED,
      workspaceId: 'ws_1',
      slug: 'acme',
    };

    await subscriber.deliver(
      'insights.delete-runs-of-deleted-workspace',
      deletedWorkspace,
    );
    await subscriber.deliver(
      'insights.delete-pull-requests-of-deleted-workspace',
      deletedWorkspace,
    );

    expect(subscriber.records.stored.size).toBe(0);
    expect(subscriber.pullRequests.stored.size).toBe(0);
  });

  it('requests a judge’s verdict on a run that ended at a judged station', async () => {
    const subscriber = subscribed();

    await subscriber.deliver('insights.judge-ended-run', runEnded());
    await subscriber.deliver('insights.judge-ended-run', runEnded());

    const judging = await subscriber.judgings.of(RunId.of('run_1'));
    expect(judging?.hasPendingJob).toBe(true);
    expect(judging?.rubric.version).toBe(RUBRIC_VERSION);
    expect(subscriber.judgings.stored.size).toBe(1);
  });

  it('judges neither a cancelled run nor one at no station', async () => {
    const subscriber = subscribed();

    await subscriber.deliver(
      'insights.judge-ended-run',
      runEnded({ outcome: 'cancelled' }),
    );
    await subscriber.deliver(
      'insights.judge-ended-run',
      runEnded({ stationId: null }),
    );

    expect(subscriber.judgings.stored.size).toBe(0);
  });

  it('records the judge’s score once, however often the verdict is received', async () => {
    const subscriber = subscribed();
    const judged = new RunJudged(
      RunId.of('run_1'),
      queuedJudging().workspaceId,
      queuedJudging().location,
      null,
      RUBRIC_VERSION,
      [true],
      1,
      'some/model',
      [reasonOf('It retried.', 0)],
      SeenEvidence.none(),
      new Date('2026-09-30T10:05:00.000Z'),
    );

    await subscriber.deliver('insights.judge-ended-run', runEnded());
    await subscriber.deliver('insights.record-judge-score', judged);
    await subscriber.deliver('insights.record-judge-score', judged);

    const [score, ...rest] = [...subscriber.scores.stored.values()];
    expect(rest).toEqual([]);
    expect(score.value).toBe(1);
  });

  it('requests no judging of a run whose end is received after its task was deleted', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.delete-runs-of-deleted-task', {
      kind: TASK_DELETED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
    });

    await subscriber.deliver('insights.judge-ended-run', runEnded());

    expect(subscriber.judgings.stored.size).toBe(0);
  });

  it('records no score for a verdict received after its task was deleted', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.judge-ended-run', runEnded());
    await subscriber.deliver('insights.delete-judgings-of-deleted-task', {
      kind: TASK_DELETED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
    });

    await subscriber.deliver(
      'insights.record-judge-score',
      new RunJudged(
        RunId.of('run_1'),
        queuedJudging().workspaceId,
        queuedJudging().location,
        null,
        RUBRIC_VERSION,
        [true],
        1,
        'some/model',
        [reasonOf('It retried.', 0)],
        SeenEvidence.none(),
        new Date('2026-09-30T10:05:00.000Z'),
      ),
    );

    expect(subscriber.scores.stored.size).toBe(0);
  });

  it('deletes the judgings and the scores of a deleted task, each in its own reaction', async () => {
    const subscriber = subscribed();
    await subscriber.deliver('insights.judge-ended-run', runEnded());
    await subscriber.scores.add(
      judgeScore('run_1', [true], { taskId: 'task_1' }),
    );
    const deleted = {
      kind: TASK_DELETED,
      taskId: 'task_1',
      workspaceId: 'ws_1',
    };

    await subscriber.deliver(
      'insights.delete-judgings-of-deleted-task',
      deleted,
    );
    await subscriber.deliver('insights.delete-scores-of-deleted-task', deleted);

    expect(subscriber.judgings.stored.size).toBe(0);
    expect(subscriber.scores.stored.size).toBe(0);
  });

  describe('every pull request in the team’s repositories', () => {
    const recordOf = (subscriber: ReturnType<typeof subscribed>) =>
      subscriber.pullRequests.at(
        WorkspaceId.of('ws_1'),
        PullRequestUrl.of(PULL),
      );

    it('records a pull request no task owns, as people’s', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );

      const record = await recordOf(subscriber);
      expect(record?.seen?.title).toBe('Retry failed uploads');
      expect(record?.owner).toBeNull();
    });

    it('records when it was ready for review, reviewed, approved, and what bots did on it, from what GitHub saw', async () => {
      const subscriber = subscribed();
      const bot = 'coderabbitai[bot]';
      const review = (
        id: number,
        state: string,
        submittedAt: string,
        over: Record<string, unknown> = {},
      ) => ({
        id,
        state,
        login: 'grace',
        byBot: false,
        submittedAt,
        dismissed: false,
        ...over,
      });

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent({
          readyForReviewAt: '2026-09-30T09:00:00.000Z',
          draftPeriods: [
            {
              from: '2026-09-30T09:20:00.000Z',
              to: '2026-09-30T09:25:00.000Z',
            },
            { from: '2026-09-30T11:00:00.000Z', to: null },
          ],
          reviews: [
            review(1, 'commented', '2026-09-30T09:10:00.000Z', {
              login: bot,
              byBot: true,
            }),
            review(2, 'changes-requested', '2026-09-30T09:30:00.000Z'),
            review(3, 'approved', '2026-09-30T10:00:00.000Z'),
            review(4, 'approved', '2026-09-30T09:40:00.000Z', {
              dismissed: true,
            }),
          ],
          botComments: [
            {
              id: 10,
              on: 'line',
              login: bot,
              opensThread: true,
              deleted: false,
            },
            {
              id: 11,
              on: 'line',
              login: bot,
              opensThread: false,
              deleted: false,
            },
            {
              id: 12,
              on: 'conversation',
              login: bot,
              opensThread: false,
              deleted: false,
            },
            {
              id: 13,
              on: 'line',
              login: bot,
              opensThread: true,
              deleted: true,
            },
          ],
          threads: [
            {
              id: 'PRRT_1',
              firstCommentId: 10,
              login: bot,
              byBot: true,
              resolved: true,
            },
            {
              id: 'PRRT_2',
              firstCommentId: null,
              login: bot,
              byBot: true,
              resolved: false,
            },
          ],
        }),
      );

      expect((await recordOf(subscriber))?.seen).toMatchObject({
        readyForReviewAt: new Date('2026-09-30T09:00:00.000Z'),
        draftPeriods: [
          {
            from: new Date('2026-09-30T09:20:00.000Z'),
            to: new Date('2026-09-30T09:25:00.000Z'),
          },
          { from: new Date('2026-09-30T11:00:00.000Z'), to: null },
        ],
        firstReviewAt: new Date('2026-09-30T09:30:00.000Z'),
        firstUnblockingReviewAt: new Date('2026-09-30T09:10:00.000Z'),
        firstApprovedAt: new Date('2026-09-30T10:00:00.000Z'),
        humanReviewedAt: [
          new Date('2026-09-30T09:30:00.000Z'),
          new Date('2026-09-30T10:00:00.000Z'),
        ],
        reviews: 2,
        reviewRounds: 2,
        botActivity: [
          {
            login: bot,
            reviews: 1,
            comments: 3,
            threads: 2,
            resolvedThreads: 1,
          },
        ],
      });
    });

    it('makes it Spotlight’s whichever it receives first, the pull request or the task opening it', async () => {
      const subscriber = subscribed();

      await subscriber.deliver('insights.record-pull-request-owner', {
        kind: PULL_REQUEST_OPENED,
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        url: PULL,
        at: '2026-09-30T08:00:00.000Z',
      });
      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );

      const record = await recordOf(subscriber);
      expect(record?.owner?.taskId.value).toBe('task_1');
      expect(record?.seen?.number).toBe(3);
    });

    it('keeps the newest of what GitHub said, however late an older word arrives', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent({ state: 'merged', version: 4 }),
      );
      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent({ state: 'open', version: 2 }),
      );

      expect((await recordOf(subscriber))?.seen?.state).toBe('merged');
    });

    it('marks people’s pull request reviewed once a review task ran on it', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );
      await subscriber.deliver('insights.record-pull-request-review-task', {
        kind: PULL_REQUEST_REVIEW_TAKEN,
        taskId: 'task_9',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        url: PULL,
      });

      expect(
        (await recordOf(subscriber))?.reviewTasks.map((each) => ({
          taskId: each.taskId.value,
          teamId: each.teamId.value,
        })),
      ).toEqual([{ taskId: 'task_9', teamId: 'team_1' }]);
    });

    const CLOSED_AT = '2026-03-01T08:00:00.000Z';

    const closedEvent = (change: Record<string, unknown> = {}) =>
      recordedEvent({
        state: 'closed',
        closedAt: CLOSED_AT,
        updatedAt: CLOSED_AT,
        ...change,
      });

    const purgedEvent = (updatedAt = CLOSED_AT) => ({
      kind: PULL_REQUEST_PURGED,
      workspaceId: 'ws_1',
      pullRequest: PULL,
      updatedAt,
    });

    const ownedEvent = (taskId = 'task_1', teamId = 'team_1') => ({
      kind: PULL_REQUEST_OPENED,
      taskId,
      workspaceId: 'ws_1',
      teamId,
      url: PULL,
      at: '2026-09-30T08:00:00.000Z',
    });

    it('keeps only a tombstone of people’s pull request once GitHub purges it, and never takes it back from a late word', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        closedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-request-purged-by-github',
        purgedEvent(),
      );
      await subscriber.deliver(
        'insights.record-seen-pull-request',
        closedEvent({ version: 3 }),
      );

      expect((await recordOf(subscriber))?.isTombstone).toBe(true);
      expect((await recordOf(subscriber))?.seen).toBeNull();
    });

    it('turns away a late word GitHub said no later than it purged it, even one saying it is open', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        closedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-request-purged-by-github',
        purgedEvent(),
      );
      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent({ updatedAt: CLOSED_AT, version: 9 }),
      );

      expect((await recordOf(subscriber))?.seen).toBeNull();
    });

    it('takes a purged pull request back once GitHub changes it later, at any version', async () => {
      const reopened = subscribed();
      const closedLater = subscribed();

      for (const subscriber of [reopened, closedLater]) {
        await subscriber.deliver(
          'insights.record-seen-pull-request',
          closedEvent(),
        );
        await subscriber.deliver(
          'insights.delete-pull-request-purged-by-github',
          purgedEvent(),
        );
      }
      await reopened.deliver(
        'insights.record-seen-pull-request',
        recordedEvent({ title: 'Reopened' }),
      );
      await closedLater.deliver(
        'insights.record-seen-pull-request',
        closedEvent({
          closedAt: '2026-09-30T08:00:00.000Z',
          updatedAt: '2026-09-30T08:00:00.000Z',
          title: 'Again',
        }),
      );

      expect((await recordOf(reopened))?.seen?.title).toBe('Reopened');
      expect((await recordOf(closedLater))?.seen?.title).toBe('Again');
    });

    it('keeps Spotlight’s pull request after GitHub purges it, and reads it anew once GitHub records it again', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        closedEvent({ version: 5 }),
      );
      await subscriber.deliver(
        'insights.record-pull-request-owner',
        ownedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-request-purged-by-github',
        purgedEvent(),
      );

      expect((await recordOf(subscriber))?.seen?.number).toBe(3);

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent({ title: 'Reopened', version: 1 }),
      );

      expect((await recordOf(subscriber))?.seen?.title).toBe('Reopened');
    });

    it('keeps only a tombstone of a deleted task’s pull request GitHub already purged', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        closedEvent(),
      );
      await subscriber.deliver(
        'insights.record-pull-request-owner',
        ownedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-request-purged-by-github',
        purgedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-requests-of-deleted-task',
        {
          kind: TASK_DELETED,
          taskId: 'task_1',
          workspaceId: 'ws_1',
        },
      );

      expect((await recordOf(subscriber))?.isTombstone).toBe(true);
    });

    it('keeps what GitHub said of a deleted team’s pull request, as nobody’s', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );
      await subscriber.deliver(
        'insights.record-pull-request-owner',
        ownedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-requests-of-deleted-team',
        {
          kind: TEAM_DELETED,
          workspaceId: 'ws_1',
          teamId: 'team_1',
        },
      );

      const record = await recordOf(subscriber);
      expect(record?.owner).toBeNull();
      expect(record?.seen?.number).toBe(3);
    });

    it('keeps only a tombstone of a deleted team’s pull request GitHub already purged', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        closedEvent(),
      );
      await subscriber.deliver(
        'insights.record-pull-request-owner',
        ownedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-request-purged-by-github',
        purgedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-requests-of-deleted-team',
        {
          kind: TEAM_DELETED,
          workspaceId: 'ws_1',
          teamId: 'team_1',
        },
      );

      expect((await recordOf(subscriber))?.isTombstone).toBe(true);
    });

    it('leaves another team’s pull request alone when a team is deleted', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );
      await subscriber.deliver(
        'insights.record-pull-request-owner',
        ownedEvent('task_1', 'team_2'),
      );
      await subscriber.deliver(
        'insights.delete-pull-requests-of-deleted-team',
        {
          kind: TEAM_DELETED,
          workspaceId: 'ws_1',
          teamId: 'team_1',
        },
      );

      expect((await recordOf(subscriber))?.owner?.teamId.value).toBe('team_2');
    });

    it('lets go of a deleted task’s pull requests but keeps what GitHub said of them', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );
      await subscriber.deliver('insights.record-pull-request-owner', {
        kind: PULL_REQUEST_OPENED,
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        url: PULL,
        at: '2026-09-30T08:00:00.000Z',
      });
      await subscriber.deliver(
        'insights.delete-pull-requests-of-deleted-task',
        {
          kind: TASK_DELETED,
          taskId: 'task_1',
          workspaceId: 'ws_1',
        },
      );
      await subscriber.deliver('insights.record-pull-request-owner', {
        kind: PULL_REQUEST_OPENED,
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        url: PULL,
        at: '2026-09-30T08:00:00.000Z',
      });

      const record = await recordOf(subscriber);
      expect(record?.owner).toBeNull();
      expect(record?.seen?.number).toBe(3);
    });

    it('deletes every pull request of a deleted workspace', async () => {
      const subscriber = subscribed();

      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );
      await subscriber.deliver(
        'insights.delete-pull-requests-of-deleted-workspace',
        {
          kind: WORKSPACE_DELETED,
          workspaceId: 'ws_1',
        },
      );
      await subscriber.deliver(
        'insights.record-seen-pull-request',
        recordedEvent(),
      );

      expect(await recordOf(subscriber)).toBeNull();
    });

    it('records no cohorts a change stack claims for another task or workspace than its run’s', async () => {
      const subscriber = subscribed();

      await subscriber.deliver('insights.record-change-shape', {
        kind: CHANGE_STACK_READY,
        repository: 'api',
        stackStartedAt: '2026-09-30T09:50:00.000Z',
        runId: 'run_1',
        taskId: 'task_2',
        workspaceId: 'ws_1',
        changeTitles: ['Fix the retry loop'],
        changeIntents: [''],
        at: '2026-09-30T10:00:00.000Z',
      });
      await subscriber.deliver('insights.record-change-shape', {
        kind: CHANGE_STACK_READY,
        repository: 'api',
        stackStartedAt: '2026-09-30T09:50:00.000Z',
        runId: 'run_1',
        taskId: 'task_1',
        workspaceId: 'ws_2',
        changeTitles: ['Fix the retry loop'],
        changeIntents: [''],
        at: '2026-09-30T10:00:00.000Z',
      });

      expect(await subscriber.shapes.forTask(TaskId.of('task_1'))).toBeNull();
      expect(await subscriber.shapes.forTask(TaskId.of('task_2'))).toBeNull();
    });

    it('records the cohorts of a run a person drove on the task', async () => {
      const subscriber = subscribed();

      await subscriber.deliver('insights.record-change-shape', {
        kind: CHANGE_STACK_READY,
        repository: 'api',
        stackStartedAt: '2026-09-30T09:50:00.000Z',
        runId: HELD.value,
        taskId: 'task_1',
        workspaceId: 'ws_1',
        changeTitles: ['Fix the retry loop'],
        changeIntents: [''],
        at: '2026-09-30T10:00:00.000Z',
      });

      expect(
        (await subscriber.shapes.forTask(TaskId.of('task_1')))?.shapes,
      ).toEqual([
        expect.objectContaining({
          repository: 'api',
          changeTitles: ['Fix the retry loop'],
        }),
      ]);
    });

    it('records the cohorts of the latest change stack a task’s run left', async () => {
      const subscriber = subscribed();

      await subscriber.deliver('insights.record-change-shape', {
        kind: CHANGE_STACK_READY,
        repository: 'api',
        stackStartedAt: '2026-09-30T09:50:00.000Z',
        runId: 'run_1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        changeTitles: ['Fix the retry loop'],
        changeIntents: ['Stop dropping uploads'],
        at: '2026-09-30T10:00:00.000Z',
      });
      await subscriber.deliver('insights.record-change-shape', {
        kind: CHANGE_STACK_READY,
        repository: 'api',
        stackStartedAt: '2026-09-30T09:50:00.000Z',
        runId: 'run_unknown',
        taskId: 'task_2',
        workspaceId: 'ws_1',
        changeTitles: ['Add a flag'],
        changeIntents: [''],
        at: '2026-09-30T10:00:00.000Z',
      });

      expect(
        (await subscriber.shapes.forTask(TaskId.of('task_1')))?.shapeOf(
          PullRequestUrl.of(PULL),
        )?.changeTitles,
      ).toEqual(['Fix the retry loop']);
      expect(
        (await subscriber.shapes.forTask(TaskId.of('task_1')))?.teamId.value,
      ).toBe('team_1');
      expect(await subscriber.shapes.forTask(TaskId.of('task_2'))).toBeNull();
    });
  });

  describe('station alerts', () => {
    const FAILING_ABOVE_HALF = AlertRule.of({
      measure: 'failed_rate',
      above: 0.5,
      over: 1,
    });

    const watched = async (
      subscriber: ReturnType<typeof subscribed>,
      runId: string,
    ) => {
      const record = await subscriber.records.of(RunId.of(runId));

      if (!record?.end) {
        throw new Error(`no ended run ${runId}`);
      }

      await subscriber.deliver(
        'insights.watch-station-after-run',
        new RunRecordEnded(
          record.runId,
          record.workspaceId,
          record.end.location,
        ),
      );
    };

    it('creates one inbox request on the run that fired a station’s alert, and resolves it once the alert resolves', async () => {
      const subscriber = subscribed([FAILING_ABOVE_HALF]);
      await subscriber.records.add(endedRecord('run_1', { ending: 'failed' }));

      await watched(subscriber, 'run_1');
      await watched(subscriber, 'run_1');
      const [fired] = subscriber.alertStates.raised;
      await subscriber.deliver(
        'insights.follow-station-alert-inbox-request',
        fired,
      );

      expect(subscriber.alerted).toEqual(['open task_1 alert_1']);

      await subscriber.records.add(
        endedRecord('run_2', {
          taskId: 'task_2',
          endedAt: new Date('2026-09-30T11:00:00.000Z'),
        }),
      );
      await watched(subscriber, 'run_2');
      const resolved = subscriber.alertStates.raised[1];
      await subscriber.deliver(
        'insights.follow-station-alert-inbox-request',
        resolved,
      );

      expect(subscriber.alerted).toEqual([
        'open task_1 alert_1',
        'resolve task_1 alert_1',
      ]);
    });

    it('resolves the inbox request even when the firing is received after the resolution', async () => {
      const subscriber = subscribed([FAILING_ABOVE_HALF]);
      await subscriber.records.add(endedRecord('run_1', { ending: 'failed' }));
      await watched(subscriber, 'run_1');
      await subscriber.records.add(
        endedRecord('run_2', {
          taskId: 'task_2',
          endedAt: new Date('2026-09-30T11:00:00.000Z'),
        }),
      );
      await watched(subscriber, 'run_2');
      const [fired, resolved] = subscriber.alertStates.raised;

      await subscriber.deliver(
        'insights.follow-station-alert-inbox-request',
        resolved,
      );
      await subscriber.deliver(
        'insights.follow-station-alert-inbox-request',
        fired,
      );

      expect(subscriber.alerted).toEqual([
        'resolve task_1 alert_1',
        'resolve task_1 alert_1',
      ]);
    });

    it('deletes the alerts of a deleted team and fires none for it after', async () => {
      const subscriber = subscribed([FAILING_ABOVE_HALF]);
      await subscriber.records.add(endedRecord('run_1', { ending: 'failed' }));
      await watched(subscriber, 'run_1');

      await subscriber.deliver('insights.delete-alerts-of-deleted-team', {
        kind: TEAM_DELETED,
        teamId: 'team_1',
        workspaceId: 'ws_1',
      });
      await watched(subscriber, 'run_1');

      expect(subscriber.alertStates.stored.size).toBe(0);
    });

    it('re-checks a changed line’s stations, resolving an alert whose rule is gone', async () => {
      const subscriber = subscribed([FAILING_ABOVE_HALF]);
      await subscriber.records.add(endedRecord('run_1', { ending: 'failed' }));
      await watched(subscriber, 'run_1');
      subscriber.alertsNow([]);

      await subscriber.deliver('insights.watch-stations-after-line-changed', {
        kind: LINE_CHANGED,
        lineId: 'line_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        stationIds: ['station_1'],
      });

      expect(subscriber.alertStates.raised.map((each) => each.kind)).toEqual([
        'station-alert.fired',
        'station-alert.resolved',
      ]);
    });

    it('watches nothing at a station with no alerts', async () => {
      const subscriber = subscribed();
      await subscriber.records.add(endedRecord('run_1', { ending: 'failed' }));

      await watched(subscriber, 'run_1');

      expect(subscriber.alertStates.stored.size).toBe(0);
    });

    it('fires no alert for a run whose task was deleted, and deletes the alerts a deleted task fired', async () => {
      const subscriber = subscribed([FAILING_ABOVE_HALF]);
      await subscriber.records.add(endedRecord('run_1', { ending: 'failed' }));
      await watched(subscriber, 'run_1');

      await subscriber.deliver('insights.delete-alerts-of-deleted-task', {
        kind: TASK_DELETED,
        taskId: 'task_1',
        workspaceId: 'ws_1',
      });
      await watched(subscriber, 'run_1');

      expect(
        (
          await subscriber.alertStates.of(StationId.of('station_1'))
        )?.firings.map((each) => each.taskId.value),
      ).toEqual([]);
    });
  });
});
