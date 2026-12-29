import { stationConfigPullRequestsInMemory } from '@insights/application/ports/station-config-pull-requests.fake-spec';
import type {
  ConfigInOrder,
  EndedRun,
  WorkPort,
} from '@insights/application/ports/work.port';
import { ReadStationInsightsHandler } from '@insights/application/queries/handlers/read-station-insights.handler';
import { ReadStationInsightsQuery } from '@insights/application/queries/read-station-insights.query';
import { AlertInbox } from '@insights/application/services/alert-inbox.service';
import { DeleteInsights } from '@insights/application/services/delete-insights.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { InsightsAccess } from '@insights/application/services/insights-access.service';
import { RecordAskingRun } from '@insights/application/services/record-asking-run.service';
import { RecordChangeChecks } from '@insights/application/services/record-change-checks.service';
import { RecordChangeShape } from '@insights/application/services/record-change-shape.service';
import { RecordChatSpend } from '@insights/application/services/record-chat-spend.service';
import { RecordChat } from '@insights/application/services/record-chat.service';
import { RecordPullRequests } from '@insights/application/services/record-pull-requests.service';
import { RecordRunAction } from '@insights/application/services/record-run-action.service';
import { RecordRunEnding } from '@insights/application/services/record-run-ending.service';
import { RecordRunMemories } from '@insights/application/services/record-run-memories.service';
import { RecordRunUsageSummary } from '@insights/application/services/record-run-usage-summary.service';
import { RecordStationPass } from '@insights/application/services/record-station-pass.service';
import { RecordSupersededRun } from '@insights/application/services/record-superseded-run.service';
import { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import { RecordTaskFailure } from '@insights/application/services/record-task-failure.service';
import { RecordTeamRunSpend } from '@insights/application/services/record-team-run-spend.service';
import { RunOutcomes } from '@insights/application/services/run-outcomes.service';
import { WatchStations } from '@insights/application/services/watch-stations.service';
import { RunRecordVersionConflictError } from '@insights/domain/exceptions/run-record-version-conflict.error';
import type { ConfigIntervalBound } from '@insights/domain/services/config-intervals';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { SpendSources } from '@insights/infrastructure/acl/spend-sources.adapter';
import { WorkRunOutcomes } from '@insights/infrastructure/acl/work-run-outcomes.adapter';
import { DrizzleChats } from '@insights/infrastructure/persistence/drizzle/ledgers/chats.ledger';
import { DrizzleDeletions } from '@insights/infrastructure/persistence/drizzle/ledgers/deletions.ledger';
import { DrizzleTeamRunSpend } from '@insights/infrastructure/persistence/drizzle/ledgers/team-run-spend.ledger';
import { costCountsIn } from '@insights/infrastructure/persistence/drizzle/readers/insights/cost-counts.sql';
import { overviewCountsIn } from '@insights/infrastructure/persistence/drizzle/readers/insights/overview-counts.sql';
import { stationCountsIn } from '@insights/infrastructure/persistence/drizzle/readers/insights/station-counts.sql';
import { DrizzleStationFacts } from '@insights/infrastructure/persistence/drizzle/readers/station-facts.reader';
import { DrizzleConfigChangeOutcomeCommentRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome-comment.repository';
import { DrizzleConfigChangeOutcomeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome.repository';
import { DrizzlePullRequestRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/pull-request-record.repository';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import { DrizzleStationAlertStateRepository } from '@insights/infrastructure/persistence/drizzle/repositories/station-alert-state.repository';
import { DrizzleTaskFailuresRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-failures.repository';
import {
  chatRecord,
  chatRunSpend,
  teamRunSpend,
} from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { DrizzleStationWatchLocks } from '@insights/infrastructure/persistence/drizzle/station-watch-locks';
import { insightsSubscribers } from '@insights/presentation/events/insights.subscribers';
import { checkOf, factOf, lastConfigRunsFrom } from '@insights/runs.fake-spec';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { CHANGE_CHECKED } from '@shared-kernel/application/integration-events/change-checked.integration-event';
import { CHAT_STARTED } from '@shared-kernel/application/integration-events/chat-started.integration-event';
import { DISPATCH_ENDED } from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import { PULL_REQUEST_OPENED } from '@shared-kernel/application/integration-events/pull-request-opened.integration-event';
import { PULL_REQUEST_UPDATED } from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import { RUN_USAGE_RECORDED } from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import { TASK_ACTED_ON } from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import { TASK_DELETED } from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import { TEAM_DELETED } from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEventSubscriber } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { projectedInsights } from './support/insights-facts';

const RECEIVED_AT = new Date('2026-09-30T12:00:00.000Z');

const WORKSPACE = 'ws_1';
const SONNET = ConfigFingerprint.of('a'.repeat(64));
const OPUS = ConfigFingerprint.of('b'.repeat(64));
const PULL = 'https://github.com/acme/api/pull/12';

const at = (hour: number) =>
  new Date(`2026-09-30T${String(hour).padStart(2, '0')}:00:00.000Z`);

const configOf = (fingerprint: string, model: string): ConfigInOrder => ({
  fingerprint,
  config: {
    prompt: 'Implement the task.',
    harness: 'claude-code',
    model,
    effort: null,
    profile: null,
    image: null,
    repositories: [{ name: 'acme/api', setup: null }],
    skills: [],
    tools: [],
    decisions: false,
    memories: false,
  },
  changes: [],
});

const ended = new Map<string, EndedRun>();

const endedRun = (
  runId: string,
  change: Partial<EndedRun> & { endedAt: Date },
): EndedRun => {
  const run: EndedRun = {
    runId: RunId.of(runId),
    workspaceId: WorkspaceId.of(WORKSPACE),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_1'),
    taskId: TaskId.of('task_1'),
    fingerprint: SONNET,
    agentFingerprint:
      change.fingerprint === undefined ? SONNET : change.fingerprint,
    runNumber: 1,
    harness: 'claude-code',
    model: 'sonnet',
    effort: null,
    profileKey: null,
    repositories: ['acme/api'],
    skills: [],
    queuedAt: new Date('2026-09-30T00:00:00.000Z'),
    startedAt: null,
    queuedMs: 0,
    runningMs: 0,
    ...change,
  };
  ended.set(runId, run);
  return run;
};

const work: WorkPort = {
  endedRun: async (runId) => ended.get(runId.value) ?? null,
  chatRunOf: async (runId) =>
    runId.value.startsWith('chat_run_')
      ? {
          runId,
          workspaceId: WorkspaceId.of(WORKSPACE),
          teamId: TeamId.of('team_left_out'),
          chatId: 'chat_planning',
          harness: 'claude-code',
          model: 'opus',
          repositories: ['acme/api'],
        }
      : null,
  taskRunOf: async (runId) => {
    const run = ended.get(runId.value);

    return run
      ? {
          runId,
          workspaceId: run.workspaceId,
          taskId: run.taskId,
          teamId: run.teamId,
        }
      : null;
  },
  unfinishedRuns: async () => [],
  traced: async () => ({ tasks: [], stations: [], outputs: new Map() }),
  configsInOrder: async (fingerprints) =>
    fingerprints.map((fingerprint, index) => ({
      ...configOf(fingerprint, fingerprint === SONNET ? 'sonnet' : 'opus'),
      changes:
        index > 0 && fingerprints[index - 1] !== fingerprint
          ? [
              {
                part: 'model',
                name: null,
                kind: 'changed' as const,
                was: fingerprints[index - 1] === SONNET ? 'sonnet' : 'opus',
                now: fingerprint === SONNET ? 'sonnet' : 'opus',
              },
            ]
          : [],
    })),
};

let database: TestDatabase;
let records: DrizzleRunRecordRepository;
let pullRequests: DrizzlePullRequestRecordRepository;
let stationFacts: DrizzleStationFacts;
let failures: DrizzleTaskFailuresRepository;
let subscribers: readonly DomainEventSubscriber[];
let listing: ReadStationInsightsHandler;
let context: DrizzleContext;
let deletions: DrizzleDeletions;
let chats: DrizzleChats;
let teamRunSpending: DrizzleTeamRunSpend;
let recorder: FactRecorder;
let configPullRequests: ReturnType<typeof stationConfigPullRequestsInMemory>;

const deliver = async (
  name: string,
  event: DomainEvent & Record<string, unknown>,
) => {
  const subscriber = subscribers.find((each) => each.name === name);

  if (!subscriber) {
    throw new Error(`no subscriber ${name}`);
  }

  await subscriber.handle(event, anOutboxRecord());
};

const runEnded = async (
  runId: string,
  change: Record<string, unknown> = {},
) => {
  const taskId = ended.get(runId)?.taskId.value ?? 'task_1';

  await deliver('insights.record-ended-run', {
    kind: DISPATCH_ENDED,
    runId,
    workspaceId: WORKSPACE,
    taskId,
    stationId: 'station_1',
    driver: 'line',
    handsOver: true,
    outcome: 'completed',
    failure: null,
    stopped: false,
    ...change,
  });
  await usageRecorded(runId, taskId);
};

const usageRecorded = (
  runId: string,
  taskId: string,
  change: Record<string, unknown> = {},
) =>
  deliver('insights.record-run-usage', {
    kind: RUN_USAGE_RECORDED,
    runId,
    workspaceId: WORKSPACE,
    requester: {
      owner: 'work',
      kind: 'task',
      id: taskId,
      token: '0',
      team: 'team_1',
    },
    listed: true,
    attempt: 1,
    usage: {
      known: true,
      ms: 60_000,
      steps: 20,
      errors: 1,
      changedLines: 0,
      contextTokens: 8_000,
      contextWindow: null,
      harnessCost: 0.4,
      harnessCurrency: 'USD',
      spentCosts: [{ amount: 0.4, currency: 'USD' }],
      unpricedCalls: 0,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      servers: [],
      skillsRead: [],
      metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
      ...change,
    },
  });

const list = (viewer = 'user_ada') =>
  listing.execute(
    new ReadStationInsightsQuery('team_1', 'line_1', 'station_1', viewer, null),
  );

beforeAll(async () => {
  database = await openDatabase('station_insights');
  context = new DrizzleContext(database.db);
  const quiet = partial<DomainEventDispatcher>({
    dispatch: async () => {},
  });
  const projected = projectedInsights(context);
  records = projected.records;
  pullRequests = projected.pullRequests;
  stationFacts = new DrizzleStationFacts(context);
  const taskActions = projected.taskActions;
  failures = new DrizzleTaskFailuresRepository(context);
  chats = new DrizzleChats(context);
  teamRunSpending = new DrizzleTeamRunSpend(context);
  const shapes = projected.shapes;
  const alertStates = new DrizzleStationAlertStateRepository(context, quiet);
  configPullRequests = stationConfigPullRequestsInMemory();
  deletions = new DrizzleDeletions(context);
  recorder = new FactRecorder(deletions);
  subscribers = insightsSubscribers({
    ending: new RecordRunEnding(work, records, recorder, context),
    superseding: new RecordSupersededRun(records, recorder, context),
    checking: new RecordChangeChecks(records, recorder, context),
    asking: new RecordAskingRun(records, recorder, context),
    acting: new RecordRunAction(work, records, recorder, context),
    deleting: new DeleteInsights(
      {
        records,
        taskActions,
        failures,
        shapes,
        pullRequests,
        alertStates,
        chats,
        teamRunSpend: teamRunSpending,
        outcomes: new DrizzleConfigChangeOutcomeRepository(context, quiet),
        outcomeComments: new DrizzleConfigChangeOutcomeCommentRepository(
          context,
        ),
      },
      deletions,
      context,
    ),
    recordingUsage: new RecordRunUsageSummary(work, records, recorder, context),
    remembering: new RecordRunMemories(work, records, recorder, context),
    passing: new RecordStationPass(records, recorder, context),
    failing: new RecordTaskFailure(failures, recorder, context),
    recordingTaskActions: new RecordTaskAction(taskActions, recorder, context),
    chatting: new RecordChat(chats, deletions, context),
    spendingInChats: new RecordChatSpend(work, chats, deletions, context),
    spendingForTeams: new RecordTeamRunSpend(
      new SpendSources({
        purposeOf: async (requester) =>
          requester.owner === 'assist' ? 'change-review.change-stack' : null,
      }),
      teamRunSpending,
      deletions,
      context,
    ),
    recording: new RecordPullRequests(pullRequests, recorder, context),
    shaping: new RecordChangeShape(work, shapes, recorder, context),
    watching: new WatchStations(
      {
        teamRepositories: async () => [],
        alertsAt: async () => null,
      },
      {
        facts: stationFacts,
        alertStates,
        locks: new DrizzleStationWatchLocks(context),
      },
      recorder,
      context,
      { generate: () => 'alert_1' },
      { now: () => new Date(), sleep: async () => {} },
    ),
    alerting: new AlertInbox(
      {
        open: async () => {},
        resolve: async () => {},
      },
      alertStates,
    ),
  });
  listing = new ReadStationInsightsHandler(
    new InsightsAccess({
      namesOf: async () => new Map(),
      viewerOf: async (_teamId, principal) =>
        principal.userId.equals(UserId.of('user_ada'))
          ? { workspaceId: WorkspaceId.of(WORKSPACE), by: principal.userId }
          : null,
    }),
    stationFacts,
    configPullRequests,
    work,
    { of: async () => null },
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('how a station’s runs turned out', () => {
  it('records an ended run with its config and run number', async () => {
    endedRun('run_1', {
      startedAt: at(8),
      endedAt: at(9),
      fingerprint: SONNET,
    });

    await runEnded('run_1', { outcome: 'failed', failure: 'exited' });

    const record = await records.of(RunId.of('run_1'));
    expect(record?.end?.ending).toBe('failed');
    expect(record?.end?.failure).toBe('exited');
    expect(record?.end?.fingerprint).toBe(SONNET);
    expect(record?.end?.runNumber).toBe(1);
    expect(record?.end?.endedAt).toEqual(at(9));
  });

  it('keeps the usage of a run it recorded first, however often the usage is announced again', async () => {
    await usageRecorded('run_1', 'task_1', {
      steps: 99,
      harnessCost: 9,
      spentCosts: [{ amount: 9, currency: 'USD' }],
    });

    const record = await records.of(RunId.of('run_1'));

    expect(record?.usage?.steps).toBe(20);
    expect(record?.usage?.spend).toEqual({ amount: 0.4, currency: 'USD' });
  });

  it('attaches the first deciding action a person took after the run', async () => {
    await deliver('insights.record-run-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      stationId: 'station_1',
      action: 'sent-back',
      by: 'user_ada',
      afterRunId: null,
      at: at(10).toISOString(),
    });
    await deliver('insights.record-run-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      stationId: 'station_1',
      action: 'accepted',
      by: 'user_ada',
      afterRunId: 'run_1',
      at: at(10).toISOString(),
    });

    const record = await records.of(RunId.of('run_1'));
    expect(record?.actions.decidingAction?.kind).toBe('sent-back');
    expect(record?.actions.decidingAction?.at).toEqual(at(10));
  });

  it('attaches checks received before and after the run ended', async () => {
    await deliver('insights.record-checked-change', {
      kind: CHANGE_CHECKED,
      repository: 'api',
      stackStartedAt: '2026-09-30T09:50:00.000Z',
      runId: 'run_2',
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      passed: true,
      at: RECEIVED_AT.toISOString(),
    });
    endedRun('run_2', {
      startedAt: at(10),
      endedAt: at(11),
      fingerprint: OPUS,
      runNumber: 2,
    });
    await runEnded('run_2');
    await deliver('insights.record-checked-change', {
      kind: CHANGE_CHECKED,
      repository: 'api',
      stackStartedAt: '2026-09-30T09:50:00.000Z',
      runId: 'run_1',
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      passed: false,
      at: RECEIVED_AT.toISOString(),
    });

    expect((await records.of(RunId.of('run_2')))?.checks).toBe('passed');
    expect((await records.of(RunId.of('run_2')))?.end?.runNumber).toBe(2);
    expect((await records.of(RunId.of('run_1')))?.checks).toBe('failed');
  });

  it('keeps the verdict of the latest handover in each repository of a run', async () => {
    const checked = (
      repository: string,
      stackStartedAt: string,
      passed: boolean,
    ) =>
      deliver('insights.record-checked-change', {
        kind: CHANGE_CHECKED,
        repository,
        stackStartedAt,
        runId: 'run_1',
        taskId: 'task_1',
        workspaceId: WORKSPACE,
        passed,
        at: RECEIVED_AT.toISOString(),
      });

    await checked('api', '2026-09-30T10:00:00.000Z', false);
    await checked('api', '2026-09-30T11:00:00.000Z', true);
    await checked('api', '2026-09-30T10:30:00.000Z', false);

    expect((await records.of(RunId.of('run_1')))?.checks).toBe('passed');

    await checked('web', '2026-09-30T11:00:00.000Z', false);

    expect((await records.of(RunId.of('run_1')))?.checks).toBe('failed');
  });

  it('follows the task’s pull request from opened to merged', async () => {
    await deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      teamId: 'team_1',
      url: PULL,
      at: at(12).toISOString(),
    });
    await deliver('insights.record-seen-pull-request', {
      kind: PULL_REQUEST_UPDATED,
      workspaceId: WORKSPACE,
      pullRequest: PULL,
      repository: 'acme/api',
      number: 7,
      title: 'Retry failed uploads',
      author: 'ada',
      authorIsBot: false,
      branch: null,
      additions: 1,
      deletions: 1,
      changedFiles: 1,
      openedAt: at(12).toISOString(),
      state: 'merged',
      closedAt: at(13).toISOString(),
      updatedAt: at(13).toISOString(),
      readyForReviewAt: at(12).toISOString(),
      draftPeriods: [],
      reviews: [],
      reviewComments: 0,
      botComments: [],
      threads: [],
      isRevert: false,
      revertedBy: null,
      version: 2,
    });

    const outcomes = await new WorkRunOutcomes(
      new RunOutcomes(stationFacts),
    ).of(['run_1', 'run_2'], null);

    expect(outcomes.get('run_1')?.pullRequestState).toBe('merged');
    expect(outcomes.get('run_2')).toMatchObject({
      fingerprint: OPUS,
      ending: 'completed',
      runNumber: 2,
      checks: 'passed',
      pullRequestState: 'merged',
    });
  });

  it('groups the station’s runs at each config change in start order, the newest first, keeping a run cancelled before it ran another config apart from the group in force', async () => {
    endedRun('run_3', {
      startedAt: at(11),
      endedAt: at(12),
      fingerprint: OPUS,
      taskId: TaskId.of('task_2'),
    });
    await runEnded('run_3', { stopped: true });
    endedRun('run_cancelled', {
      endedAt: new Date('2026-09-30T10:30:00.000Z'),
      fingerprint: SONNET,
    });
    await runEnded('run_cancelled', { outcome: 'cancelled' });
    endedRun('run_4', {
      startedAt: at(13),
      endedAt: at(14),
      fingerprint: SONNET,
    });
    await runEnded('run_4');

    const outcomes = await list();

    expect(
      outcomes.groups.map((group) => ({
        firstRunId: group.firstRunId,
        fingerprint: group.fingerprint,
        ran: group.ran,
        model: group.config?.model,
        changes: group.changes.map((each) => [each.was, each.now]),
        runs: group.runs.map((each) => [each.runId, each.ending]),
      })),
    ).toEqual([
      {
        firstRunId: 'run_4',
        fingerprint: SONNET,
        ran: true,
        model: 'sonnet',
        changes: [['opus', 'sonnet']],
        runs: [['run_4', 'completed']],
      },
      {
        firstRunId: 'run_3',
        fingerprint: OPUS,
        ran: true,
        model: 'opus',
        changes: [],
        runs: [['run_3', 'stopped']],
      },
      {
        firstRunId: 'run_cancelled',
        fingerprint: SONNET,
        ran: false,
        model: 'sonnet',
        changes: [['opus', 'sonnet']],
        runs: [['run_cancelled', 'cancelled']],
      },
      {
        firstRunId: 'run_2',
        fingerprint: OPUS,
        ran: true,
        model: 'opus',
        changes: [['sonnet', 'opus']],
        runs: [['run_2', 'completed']],
      },
      {
        firstRunId: 'run_1',
        fingerprint: SONNET,
        ran: true,
        model: 'sonnet',
        changes: [],
        runs: [['run_1', 'failed']],
      },
    ]);
    expect(outcomes.groups[2]?.tally).toMatchObject({
      runs: 0,
      cancelled: 1,
    });
    expect(outcomes.groups[1]?.tally).toMatchObject({
      runs: 1,
      cancelled: 0,
      stopped: 1,
      resolutions: {
        accepted: 0,
        sentBack: 0,
        movedOn: 0,
        failed: 0,
        other: 1,
      },
      cost: { amount: 0.4, currency: 'USD' },
    });
    expect(outcomes.groups[0]?.tally).toMatchObject({
      runs: 1,
      resolutions: { accepted: 1, other: 0 },
      merged: 1,
    });
    expect(outcomes.groups[3]?.tally).toMatchObject({
      runs: 1,
      cancelled: 0,
      stopped: 0,
      checksPassed: 1,
      resolutions: { accepted: 0, other: 1 },
      merged: 1,
      cost: { amount: 0.4, currency: 'USD' },
    });
    expect(outcomes.groups[4]?.tally).toMatchObject({
      runs: 1,
      failed: 1,
      checksFailed: 1,
      resolutions: {
        accepted: 0,
        sentBack: 1,
        movedOn: 0,
        failed: 0,
        other: 0,
      },
      merged: 1,
    });
    expect(outcomes.inForce).toEqual({
      live: null,
      tally: expect.objectContaining({ runs: 1, cancelled: 0 }) as unknown,
      taskFailures: [],
      runFailures: [],
    });
  });

  it('shows on each group the latest pull request Spotlight opened proposing its config at the station, and none on a config it proposed nowhere', async () => {
    const opened = (
      id: string,
      fingerprint: string,
      hour: number,
      stationId = 'station_1',
    ) =>
      configPullRequests.opened({
        configPullRequestId: id,
        workspaceId: WorkspaceId.of(WORKSPACE),
        teamId: TeamId.of('team_1'),
        stationId: StationId.of(stationId),
        fingerprint,
        url: PullRequestUrl.of(`https://github.com/acme/platform/pull/${id}`),
        openedAt: at(hour),
      });

    opened('41', OPUS, 7);
    opened('42', OPUS, 9);
    opened('43', SONNET, 9, 'station_2');

    const outcomes = await list();

    expect(
      outcomes.groups.map((group) => [group.firstRunId, group.pullRequest]),
    ).toEqual([
      ['run_4', null],
      ['run_3', { url: 'https://github.com/acme/platform/pull/42' }],
      ['run_cancelled', null],
      ['run_2', { url: 'https://github.com/acme/platform/pull/42' }],
      ['run_1', null],
    ]);
  });

  it('carries on the config of the station’s last config run before the oldest listed run, setting the oldest group against it', async () => {
    const lastOf = async (last: number) =>
      (
        await listing.execute(
          new ReadStationInsightsQuery(
            'team_1',
            'line_1',
            'station_1',
            'user_ada',
            last,
          ),
        )
      ).groups.map((group) => ({
        firstRunId: group.firstRunId,
        fingerprint: group.fingerprint,
        changes: group.changes.map((each) => [each.was, each.now]),
        runs: group.runs.map((each) => each.runId),
      }));

    expect(await lastOf(2)).toEqual([
      {
        firstRunId: 'run_4',
        fingerprint: SONNET,
        changes: [['opus', 'sonnet']],
        runs: ['run_4'],
      },
      {
        firstRunId: 'run_3',
        fingerprint: OPUS,
        changes: [],
        runs: ['run_3'],
      },
    ]);
    expect(await lastOf(1)).toEqual([
      {
        firstRunId: 'run_4',
        fingerprint: SONNET,
        changes: [['opus', 'sonnet']],
        runs: ['run_4'],
      },
    ]);
  });

  it('finds no team for someone not on it', async () => {
    await expect(list('user_eve')).rejects.toMatchObject({
      kind: 'not-found',
    });
  });

  it('does not write over a record that changed since it was read', async () => {
    const read = await records.of(RunId.of('run_3'));

    if (!read) {
      throw new Error('not stored');
    }

    await records.save(read.recordCheck(checkOf('passed', RECEIVED_AT)));

    await expect(
      records.save(read.recordCheck(checkOf('failed', RECEIVED_AT))),
    ).rejects.toBeInstanceOf(RunRecordVersionConflictError);
  });

  it('deletes the runs and pull request of a deleted task', async () => {
    const deleted = {
      kind: TASK_DELETED,
      taskId: 'task_1',
      workspaceId: WORKSPACE,
    };

    await deliver('insights.record-run-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      stationId: 'station_1',
      action: 'answered',
      by: 'user_ada',
      afterRunId: 'run_9',
      at: at(14).toISOString(),
    });
    expect(await records.of(RunId.of('run_9'))).not.toBeNull();

    await deliver('insights.delete-runs-of-deleted-task', deleted);
    await deliver('insights.delete-pull-requests-of-deleted-task', deleted);

    expect(await records.of(RunId.of('run_1'))).toBeNull();
    expect(await records.of(RunId.of('run_9'))).toBeNull();
    expect(await records.of(RunId.of('run_3'))).not.toBeNull();
    expect((await list()).groups.flatMap((each) => each.runs)).toHaveLength(1);
  });

  it('records nothing more of a deleted task, however late its events arrive', async () => {
    await deliver('insights.record-run-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      stationId: 'station_1',
      action: 'answered',
      by: 'user_ada',
      afterRunId: 'run_10',
      at: at(15).toISOString(),
    });
    await deliver('insights.record-pull-request-owner', {
      kind: PULL_REQUEST_OPENED,
      taskId: 'task_1',
      workspaceId: WORKSPACE,
      teamId: 'team_1',
      url: 'https://github.com/acme/api/pull/99',
      at: at(15).toISOString(),
    });

    expect(await records.of(RunId.of('run_10'))).toBeNull();
    expect(await pullRequests.ownedBy([TaskId.of('task_1')])).toEqual([]);
  });

  it('records nothing of a task whose events arrive while its deletion is under way, once the deletion commits', async () => {
    let locked: () => void = () => {};
    let release: () => void = () => {};
    const deletionLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deletion = context.inTransaction(async () => {
      await deletions.markDeleted(
        DeletionScope.ofTask(WorkspaceId.of(WORKSPACE), TaskId.of('task_9')),
      );
      locked();
      await released;
    });
    await deletionLocked;

    const noting = deliver('insights.record-run-action', {
      kind: TASK_ACTED_ON,
      taskId: 'task_9',
      workspaceId: WORKSPACE,
      stationId: 'station_1',
      action: 'answered',
      by: 'user_ada',
      afterRunId: 'run_90',
      at: at(16).toISOString(),
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await deletion;
    await noting;

    expect(await records.of(RunId.of('run_90'))).toBeNull();
  });

  it('records nothing more of a deleted team, however late its events arrive', async () => {
    await deliver('insights.delete-chats-of-deleted-team', {
      kind: TEAM_DELETED,
      workspaceId: WORKSPACE,
      teamId: 'team_gone',
      key: 'gone',
    });

    await deliver('insights.record-started-chat', {
      kind: CHAT_STARTED,
      chatId: 'chat_gone',
      workspaceId: WORKSPACE,
      teamId: 'team_gone',
      by: 'user_ada',
      at: at(16).toISOString(),
    });

    expect(
      await database.db
        .select()
        .from(chatRecord)
        .where(eq(chatRecord.chatId, 'chat_gone')),
    ).toEqual([]);
  });
});

describe('the config runs a station’s runs make', () => {
  let configIntervals: DrizzleRunRecordRepository;
  const plannedRuns: string[] = [];

  interface Planned {
    readonly runId: string;
    readonly fingerprint: string | null;
    readonly startedAt: Date | null;
    readonly endedAt: Date;
    readonly outcome?: 'cancelled' | 'failed';
  }

  const minute = (minutes: number) =>
    new Date(Date.UTC(2026, 9, 1, 9, minutes));

  const planned = (
    runId: string,
    fingerprint: string | null,
    startedAt: number | null,
    change: { endedAt?: number; outcome?: 'cancelled' | 'failed' } = {},
  ): Planned => ({
    runId,
    fingerprint,
    startedAt: startedAt === null ? null : minute(startedAt),
    endedAt: minute(change.endedAt ?? (startedAt ?? 0) + 30),
    outcome: change.outcome,
  });

  const ranAt = async (
    stationId: string,
    runs: readonly Planned[],
    teamId = 'team_1',
  ) => {
    const noting = new RecordRunEnding(
      work,
      configIntervals,
      new FactRecorder(deletions),
      context,
    );

    for (const run of runs) {
      endedRun(run.runId, {
        stationId: StationId.of(stationId),
        teamId: TeamId.of(teamId),
        taskId: TaskId.of(`task_${teamId}_${stationId}`),
        fingerprint: ConfigFingerprint.readable(run.fingerprint),
        startedAt: run.startedAt,
        endedAt: run.endedAt,
      });
      plannedRuns.push(run.runId);
    }
    for (const run of [...runs].reverse()) {
      const outcome = run.outcome ?? 'completed';

      await noting.ended({
        runId: run.runId,
        taskId: `task_${teamId}_${stationId}`,
        stationId,
        ending: outcome,
        failure: outcome === 'failed' ? 'exited' : null,
        drivenByAPerson: false,
      });
    }
  };

  beforeAll(async () => {
    configIntervals = records;

    await ranAt('station_aba', [
      planned('aba_1', SONNET, 1),
      planned('aba_2', OPUS, 2),
      planned('aba_3', SONNET, 3),
      planned('aba_4', SONNET, 4),
    ]);
    await ranAt('station_aba', [planned('aba_elsewhere', OPUS, 3)], 'team_2');
    await ranAt('station_tie', [
      planned('tie_b', OPUS, 5),
      planned('tie_a', SONNET, 5),
      planned('tie_c', SONNET, 6),
    ]);
    await ranAt('station_unstarted', [
      planned('unstarted_1', SONNET, 1),
      planned('unstarted_cancelled', OPUS, null, {
        endedAt: 2,
        outcome: 'cancelled',
      }),
      planned('unstarted_2', SONNET, 3),
      planned('unstarted_failed', OPUS, null, {
        endedAt: 4,
        outcome: 'failed',
      }),
      planned('unstarted_3', SONNET, 5),
    ]);
    await ranAt('station_unconfigured', [
      planned('unconfigured_1', SONNET, 1),
      planned('unconfigured_none', null, 2),
      planned('unconfigured_not_sha', 'not-a-sha-256', 3),
      planned('unconfigured_2', SONNET, 4),
      planned('unconfigured_late', OPUS, 0, { endedAt: 50 }),
    ]);
  });

  it('reads the last run that ran a config before each station’s time, passing over runs that never started and other teams’ runs', async () => {
    const lastFrom = async (
      named: readonly (Omit<ConfigIntervalBound, 'stationId'> & {
        readonly stationId: string;
      })[],
      teamId = 'team_1',
    ) => {
      const bounds = named.map((each) => ({
        ...each,
        stationId: StationId.of(each.stationId),
      }));
      const fromSql = (
        await context.inTransaction(() =>
          stationFacts.lastConfigRunsBefore(TeamId.of(teamId), bounds),
        )
      )
        .map((each) => each.runId.value)
        .sort();
      const records = await configIntervals.ofRuns(
        plannedRuns.map((each) => RunId.of(each)),
      );
      const fromDomain = lastConfigRunsFrom(
        records
          .filter((each) => each.end?.location.teamId.value === teamId)
          .map(factOf),
        bounds,
      )
        .map((each) => each.runId.value)
        .sort();

      expect(fromSql).toEqual(fromDomain);

      return fromSql;
    };

    expect(
      await lastFrom([
        { stationId: 'station_aba', from: minute(3) },
        { stationId: 'station_unstarted', from: minute(5) },
        { stationId: 'station_tie', from: minute(5) },
        { stationId: 'station_unconfigured', from: minute(4) },
      ]),
    ).toEqual(['aba_2', 'unconfigured_1', 'unstarted_2']);
    expect(
      await lastFrom([{ stationId: 'station_aba', from: minute(4) }], 'team_2'),
    ).toEqual(['aba_elsewhere']);
    expect(
      await lastFrom([
        { stationId: 'station_aba', from: minute(9) },
        { stationId: 'station_aba', from: minute(2) },
      ]),
    ).toEqual(['aba_1']);
    expect(
      await lastFrom([
        {
          stationId: 'station_tie',
          from: minute(5),
          fromRun: RunId.of('tie_b'),
        },
      ]),
    ).toEqual(['tie_a']);
    expect(
      await lastFrom([
        {
          stationId: 'station_tie',
          from: minute(5),
          fromRun: RunId.of('tie_a'),
        },
      ]),
    ).toEqual([]);
    expect(await lastFrom([])).toEqual([]);
  });
  const listedAt = async (stationId: string, last: number | null = null) =>
    (
      await listing.execute(
        new ReadStationInsightsQuery(
          'team_1',
          'line_1',
          stationId,
          'user_ada',
          last,
        ),
      )
    ).groups.map((group) => ({
      firstRunId: group.firstRunId,
      fingerprint: group.fingerprint,
      ran: group.ran,
      changes: group.changes.map((each) => [each.was, each.now]),
      runs: group.runs.map((each) => each.runId),
      failed: group.tally.failed,
    }));

  it('lists runs meant for a config that failed to provision apart from the group in force, A, B never ran, A again', async () => {
    await ranAt('station_never', [
      planned('never_a1', SONNET, 1),
      planned('never_b1', OPUS, null, { endedAt: 2, outcome: 'failed' }),
      planned('never_b2', OPUS, null, { endedAt: 3, outcome: 'failed' }),
      planned('never_a2', SONNET, 4),
    ]);

    expect(await listedAt('station_never')).toEqual([
      {
        firstRunId: 'never_a2',
        fingerprint: SONNET,
        ran: true,
        changes: [],
        runs: ['never_a2'],
        failed: 0,
      },
      {
        firstRunId: 'never_b1',
        fingerprint: OPUS,
        ran: false,
        changes: [['sonnet', 'opus']],
        runs: ['never_b2', 'never_b1'],
        failed: 2,
      },
      {
        firstRunId: 'never_a1',
        fingerprint: SONNET,
        ran: true,
        changes: [],
        runs: ['never_a1'],
        failed: 0,
      },
    ]);
  });

  it('lists the latest-started runs, not the latest-ended, carrying on from the run before the oldest, though it began at the same instant', async () => {
    await ranAt('station_order', [
      planned('order_long', OPUS, 1, { endedAt: 59 }),
      planned('order_x', SONNET, 5),
      planned('order_y', OPUS, 5),
    ]);

    expect(await listedAt('station_order', 1)).toEqual([
      {
        firstRunId: 'order_y',
        fingerprint: OPUS,
        ran: true,
        changes: [['sonnet', 'opus']],
        runs: ['order_y'],
        failed: 0,
      },
    ]);
    expect(
      (await listedAt('station_order', 2)).map((each) => each.runs),
    ).toEqual([['order_y'], ['order_x']]);
  });
});

describe('what the stations’ signals leave out, and what Agent chats spent', () => {
  const TEAM = TeamId.of('team_left_out');
  const ON = new Date('2026-11-01T05:00:00.000Z');
  const inPeriod = () => ({
    workspaceId: WorkspaceId.of(WORKSPACE),
    teamId: TEAM,
    period: InsightsPeriod.of('7d', new Date('2026-11-02T00:00:00.000Z')),
  });
  const chatUsage = (
    runId: string,
    cost: number | null,
    meteredCost: number | null = null,
  ) => ({
    kind: RUN_USAGE_RECORDED,
    runId,
    workspaceId: WORKSPACE,
    requester: {
      owner: 'work',
      kind: 'chat',
      id: 'chat_planning',
      token: null,
      team: TEAM.value,
    },
    listed: true,
    attempt: 1,
    usage: {
      known: true,
      ms: 60_000,
      steps: 4,
      errors: 0,
      changedLines: 0,
      contextTokens: null,
      contextWindow: null,
      harnessCost: cost,
      harnessCurrency: cost === null ? null : 'USD',
      spentCosts: cost === null ? [] : [{ amount: cost, currency: 'USD' }],
      unpricedCalls: 0,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      servers: [],
      skillsRead: [],
      metered:
        meteredCost === null
          ? { calls: 0, inputTokens: 0, outputTokens: 0, cost: null }
          : {
              calls: 1,
              inputTokens: 100,
              outputTokens: 10,
              cost: { amount: meteredCost, currency: 'USD' },
            },
    },
  });

  beforeAll(async () => {
    const runs: readonly [string, string | null][] = [
      ['left_refused_1', 'refused'],
      ['left_refused_2', 'refused'],
      ['left_lost', 'runner-lost'],
      ['left_timed_out', 'timed-out'],
      ['left_cancelled', 'timed-out'],
      ['left_worked', null],
    ];

    for (const [runId, failure] of runs) {
      endedRun(runId, {
        teamId: TEAM,
        stationId: StationId.of('station_left'),
        taskId: TaskId.of(`task_${runId}`),
        model: 'sonnet',
        startedAt: failure === 'refused' ? null : ON,
        endedAt: ON,
      });
      await runEnded(
        runId,
        failure === null
          ? {}
          : {
              outcome:
                runId === 'left_cancelled'
                  ? 'cancelled'
                  : failure === 'timed-out'
                    ? 'exhausted'
                    : 'failed',
              failure,
            },
      );
    }

    await deliver(
      'insights.record-chat-run-spend',
      chatUsage('chat_run_1', 0.5),
    );
    await deliver(
      'insights.record-chat-run-spend',
      chatUsage('chat_run_1', 0.9),
    );
    await deliver(
      'insights.record-chat-run-spend',
      chatUsage('chat_run_2', 0.2, 0.1),
    );
  });

  it('counts for a station only the runs that ended in its own work, and says why the others were left out', async () => {
    const counts = await overviewCountsIn(database.db, inPeriod());

    expect(counts.current.runs).toBe(6);
    expect(
      counts.stations.stations.find((each) => each.stationId === 'station_left')
        ?.current.runs,
    ).toBe(3);
    expect(
      [...counts.leftOut].sort((a, b) => a.cause.localeCompare(b.cause)),
    ).toEqual([
      { cause: 'infrastructure', runs: 1 },
      { cause: 'refused', runs: 2 },
    ]);
  });

  it('counts a timed-out run against its station as a run failure, also one cancelled as it waited to try again, and names them', async () => {
    const { stations } = await overviewCountsIn(database.db, inPeriod());
    const station = stations.stations.find(
      (each) => each.stationId === 'station_left',
    );

    expect(stations.team.current.failed).toBe(2);
    expect(station?.current).toMatchObject({ failed: 2, timedOut: 2 });
    expect(station?.runFailures).toMatchObject([
      { failure: 'timed-out', runs: 2 },
    ]);
    expect([...(station?.runFailures[0]?.runIds ?? [])].sort()).toEqual([
      'left_cancelled',
      'left_timed_out',
    ]);
  });

  it('leaves the same runs out of the Stations tab', async () => {
    const counts = await stationCountsIn(database.db, inPeriod());
    const station = counts.stations.find(
      (each) => each.stationId === 'station_left',
    );

    expect(station?.current.runs).toBe(3);
    expect(counts.team.current.runs).toBe(3);
    expect(station?.runFailures.map((each) => each.failure)).toEqual([
      'timed-out',
    ]);
  });

  it('adds what Agent chats spent to the Overview’s spend, and to the day it was spent', async () => {
    const counts = await overviewCountsIn(database.db, inPeriod());
    const day = counts.spending.get('2026-11-01');

    expect(counts.current.spend?.currency).toBe('USD');
    expect(counts.current.spend?.amount).toBeCloseTo(6 * 0.4 + 0.5 + 0.3);
    expect(day?.runs).toBe(6);
    expect(day?.spend?.amount).toBeCloseTo(6 * 0.4 + 0.5 + 0.3);
  });

  it('adds what Agent chats spent to the spend, once per run, as a place of its own beside the stations', async () => {
    const { current } = await costCountsIn(database.db, inPeriod());

    expect(current.spend?.currency).toBe('USD');
    expect(current.spend?.amount).toBeCloseTo(6 * 0.4 + 0.5 + 0.3);
    expect(current.meteredSpend?.amount).toBeCloseTo(0.1);
    const share = (part: string, key: string | null) =>
      current.shares.find((each) => each.part === part && each.key === key);
    const link = (source: string, sourceKey: string | null, target: string) =>
      current.links.find(
        (each) =>
          each.source.kind === source &&
          each.source.key === sourceKey &&
          each.target.kind === target,
      );

    expect(share('station', null)).toMatchObject({ runs: 2, stationRuns: 0 });
    expect(share('station', null)?.amount).toBeCloseTo(0.8);
    expect(share('model', 'opus')).toMatchObject({ runs: 2, stationRuns: 0 });
    expect(share('model', 'opus')?.amount).toBeCloseTo(0.7);
    expect(share('model', 'sonnet')).toMatchObject({ runs: 6, stationRuns: 6 });
    expect(share('tool-models', null)).toMatchObject({
      runs: 1,
      stationRuns: 0,
    });
    expect(share('tool-models', null)?.amount).toBeCloseTo(0.1);
    expect(link('model', 'opus', 'station')?.target.key).toBeNull();
    expect(link('model', 'opus', 'station')?.amount).toBeCloseTo(0.7);
    expect(link('tool-models', null, 'station')?.target.key).toBeNull();
    expect(link('tool-models', null, 'station')?.amount).toBeCloseTo(0.1);
    expect(link('station', null, 'repository')?.target.key).toBe('acme/api');
    expect(link('station', null, 'repository')?.amount).toBeCloseTo(0.8);
  });

  it('forgets what a deleted team’s Agent chats spent', async () => {
    await deliver('insights.delete-chats-of-deleted-team', {
      kind: TEAM_DELETED,
      workspaceId: WORKSPACE,
      teamId: TEAM.value,
      key: 'left-out',
    });

    expect(
      await database.db
        .select()
        .from(chatRunSpend)
        .where(eq(chatRunSpend.teamId, TEAM.value)),
    ).toEqual([]);
  });
});

describe('what the runs Spotlight ran for a team spent', () => {
  const TEAM = TeamId.of('team_paid_for');
  const ON = new Date('2026-11-01T05:00:00.000Z');
  const inPeriod = () => ({
    workspaceId: WorkspaceId.of(WORKSPACE),
    teamId: TEAM,
    period: InsightsPeriod.of('7d', new Date('2026-11-02T00:00:00.000Z')),
  });
  const usage = (
    runId: string,
    owner: string,
    kind: string,
    cost: number,
    attempt = 1,
  ) => ({
    kind: RUN_USAGE_RECORDED,
    runId,
    workspaceId: WORKSPACE,
    requester: { owner, kind, id: `${kind}_1`, token: null, team: TEAM.value },
    listed: false,
    attempt,
    usage: {
      known: true,
      ms: 30_000,
      steps: 2,
      errors: 0,
      changedLines: 0,
      contextTokens: null,
      contextWindow: null,
      harnessCost: cost,
      harnessCurrency: 'USD',
      spentCosts: [{ amount: cost, currency: 'USD' }],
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

  beforeAll(async () => {
    endedRun('paid_task', {
      teamId: TEAM,
      stationId: StationId.of('station_paid'),
      taskId: TaskId.of('task_paid'),
      startedAt: ON,
      endedAt: ON,
    });
    await runEnded('paid_task');
    await deliver(
      'insights.record-team-run-spend',
      usage('paid_task', 'work', 'task', 0.4),
    );
    await deliver(
      'insights.record-team-run-spend',
      usage('stack_run_1', 'assist', 'session', 1),
    );
    await deliver(
      'insights.record-team-run-spend',
      usage('stack_run_1', 'assist', 'session', 1.4, 2),
    );
    await deliver(
      'insights.record-team-run-spend',
      usage('stack_run_1', 'assist', 'session', 1.5, 2),
    );
    await deliver(
      'insights.record-team-run-spend',
      usage('stack_run_1', 'assist', 'session', 0.2),
    );
    await deliver(
      'insights.record-team-run-spend',
      usage('replay_run_1', 'replays', 'replay', 0.6),
    );
  });

  it('adds them to the spend, by where they came from, and leaves them out of the stations’ slices', async () => {
    const { current } = await costCountsIn(database.db, inPeriod());

    expect(current.spend?.amount).toBeCloseTo(0.4 + 1.5 + 0.6);
    expect(
      current.sources.map(({ source, runs }) => ({ source, runs })),
    ).toEqual([
      { source: 'assist.change-review.change-stack', runs: 1 },
      { source: 'replays.replay', runs: 1 },
      { source: 'work.task', runs: 1 },
    ]);
    expect(
      current.sources.find((each) => each.source === 'replays.replay')?.amount,
    ).toBeCloseTo(0.6);
    expect(
      current.shares
        .filter((each) => each.part === 'station')
        .map(({ key, amount }) => ({ key, amount })),
    ).toEqual([{ key: 'station_paid', amount: 0.4 }]);
  });

  it('adds them to the Overview’s spend and to the day they were spent', async () => {
    const counts = await overviewCountsIn(database.db, inPeriod());

    expect(counts.current.spend?.amount).toBeCloseTo(2.5);
    expect(counts.spending.get('2026-11-01')?.spend?.amount).toBeCloseTo(2.5);
    expect(counts.sources).toHaveLength(3);
  });

  it('forgets what a deleted team’s runs spent', async () => {
    await deliver('insights.delete-team-run-spend-of-deleted-team', {
      kind: TEAM_DELETED,
      workspaceId: WORKSPACE,
      teamId: TEAM.value,
      key: 'paid-for',
    });

    expect(
      await database.db
        .select()
        .from(teamRunSpend)
        .where(eq(teamRunSpend.teamId, TEAM.value)),
    ).toEqual([]);
  });
});
