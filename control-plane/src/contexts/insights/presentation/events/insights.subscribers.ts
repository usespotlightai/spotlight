import type { AlertInbox } from '@insights/application/services/alert-inbox.service';
import type { DeleteInsights } from '@insights/application/services/delete-insights.service';
import type { RecordAskingRun } from '@insights/application/services/record-asking-run.service';
import type { RecordChangeChecks } from '@insights/application/services/record-change-checks.service';
import type { RecordChangeShape } from '@insights/application/services/record-change-shape.service';
import type { RecordChatSpend } from '@insights/application/services/record-chat-spend.service';
import type { RecordChat } from '@insights/application/services/record-chat.service';
import type { RecordPullRequests } from '@insights/application/services/record-pull-requests.service';
import type { RecordRunAction } from '@insights/application/services/record-run-action.service';
import type { RecordRunEnding } from '@insights/application/services/record-run-ending.service';
import type { RecordRunMemories } from '@insights/application/services/record-run-memories.service';
import type { RecordRunUsageSummary } from '@insights/application/services/record-run-usage-summary.service';
import type { RecordStationPass } from '@insights/application/services/record-station-pass.service';
import type { RecordSupersededRun } from '@insights/application/services/record-superseded-run.service';
import type { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import type { RecordTaskFailure } from '@insights/application/services/record-task-failure.service';
import type { RecordTeamRunSpend } from '@insights/application/services/record-team-run-spend.service';
import type { WatchStations } from '@insights/application/services/watch-stations.service';
import type { PullRequestRecordClosed } from '@insights/domain/events/pull-request-record-closed.event';
import type { RunOutcomeChanged } from '@insights/domain/events/run-outcome-changed.event';
import type { RunRecordEnded } from '@insights/domain/events/run-record-ended.event';
import type { StationAlertFired } from '@insights/domain/events/station-alert-fired.event';
import type { StationAlertReopened } from '@insights/domain/events/station-alert-reopened.event';
import type { StationAlertResolved } from '@insights/domain/events/station-alert-resolved.event';
import type { TaskQuestionReachedPeople } from '@insights/domain/events/task-question-reached-people.event';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { observedPullRequestOf } from '@insights/presentation/events/github-pull-request.translation';
import { runEndedOf } from '@insights/presentation/events/run-ended.translation';
import {
  CHANGE_CHECKED,
  type ChangeCheckedIntegrationEvent,
} from '@shared-kernel/application/integration-events/change-checked.integration-event';
import {
  CHANGE_STACK_READY,
  type ChangeStackReadyIntegrationEvent,
} from '@shared-kernel/application/integration-events/change-stack-ready.integration-event';
import {
  CHAT_STARTED,
  type ChatStartedIntegrationEvent,
} from '@shared-kernel/application/integration-events/chat-started.integration-event';
import {
  DISPATCH_BRIEFED,
  type DispatchBriefedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-briefed.integration-event';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import {
  DISPATCH_SUPERSEDED,
  type DispatchSupersededIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-superseded.integration-event';
import {
  LINE_CHANGED,
  type LineChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-changed.integration-event';
import {
  MEMORIES_USED,
  type MemoriesUsedIntegrationEvent,
} from '@shared-kernel/application/integration-events/memories-used.integration-event';
import {
  PULL_REQUEST_CONFLICTED,
  type PullRequestConflictedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-conflicted.integration-event';
import {
  PULL_REQUEST_OPENED,
  type PullRequestOpenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-opened.integration-event';
import {
  PULL_REQUEST_PURGED,
  type PullRequestPurgedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-purged.integration-event';
import {
  PULL_REQUEST_REVIEW_TAKEN,
  type PullRequestReviewTakenIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-review-taken.integration-event';
import {
  PULL_REQUEST_UPDATED,
  type PullRequestUpdatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import {
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import {
  TASK_AGENT_ANSWER_CORRECTED,
  type TaskAgentAnswerCorrectedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-agent-answer-corrected.integration-event';
import {
  TASK_ANSWERED_BY_AGENT,
  type TaskAnsweredByAgentIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-answered-by-agent.integration-event';
import {
  TASK_ASK_LEFT_TO_PEOPLE,
  type TaskAskLeftToPeopleIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-ask-left-to-people.integration-event';
import {
  TASK_ASKED,
  type TaskAskedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-asked.integration-event';
import {
  TASK_DELETED,
  type TaskDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import {
  TASK_FAILED,
  type TaskFailedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-failed.integration-event';
import {
  TASK_OPENED,
  type TaskOpenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-opened.integration-event';
import {
  TASK_PASSED,
  type TaskPassedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-passed.integration-event';
import {
  TASK_QUESTION_TAKEN,
  type TaskQuestionTakenIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-question-taken.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  WORKSPACE_DELETED,
  type WorkspaceDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-deleted.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface InsightsHandlers {
  readonly ending: RecordRunEnding;
  readonly superseding: RecordSupersededRun;
  readonly checking: RecordChangeChecks;
  readonly asking: RecordAskingRun;
  readonly acting: RecordRunAction;
  readonly deleting: DeleteInsights;
  readonly recordingUsage: RecordRunUsageSummary;
  readonly remembering: RecordRunMemories;
  readonly passing: RecordStationPass;
  readonly failing: RecordTaskFailure;
  readonly recordingTaskActions: RecordTaskAction;
  readonly chatting: RecordChat;
  readonly spendingInChats: RecordChatSpend;
  readonly spendingForTeams: RecordTeamRunSpend;
  readonly recording: RecordPullRequests;
  readonly shaping: RecordChangeShape;
  readonly watching: WatchStations;
  readonly alerting: AlertInbox;
}

type DeletedEvent =
  | TaskDeletedIntegrationEvent
  | TeamDeletedIntegrationEvent
  | WorkspaceDeletedIntegrationEvent;

type ScopeKind = DeletionScope['kind'];

const DELETED: Record<ScopeKind, string> = {
  task: TASK_DELETED,
  team: TEAM_DELETED,
  workspace: WORKSPACE_DELETED,
};

const scopeOf = (event: DeletedEvent): DeletionScope => {
  const workspaceId = WorkspaceId.of(event.workspaceId);

  switch (event.kind) {
    case TASK_DELETED:
      return DeletionScope.ofTask(workspaceId, TaskId.of(event.taskId));
    case TEAM_DELETED:
      return DeletionScope.ofTeam(workspaceId, TeamId.of(event.teamId));
    case WORKSPACE_DELETED:
      return DeletionScope.ofWorkspace(workspaceId);
  }
};

const EVERY_SCOPE: readonly ScopeKind[] = ['task', 'team', 'workspace'];

const ERASED: readonly {
  readonly name: string;
  readonly scopes: readonly ScopeKind[];
  readonly erase: (
    deleting: DeleteInsights,
    scope: DeletionScope,
  ) => Promise<void>;
}[] = [
  {
    name: 'runs',
    scopes: EVERY_SCOPE,
    erase: (deleting, scope) => deleting.runRecords(scope),
  },
  {
    name: 'task-actions',
    scopes: EVERY_SCOPE,
    erase: (deleting, scope) => deleting.taskActions(scope),
  },
  {
    name: 'failures',
    scopes: EVERY_SCOPE,
    erase: (deleting, scope) => deleting.failures(scope),
  },
  {
    name: 'change-shapes',
    scopes: EVERY_SCOPE,
    erase: (deleting, scope) => deleting.changeShapes(scope),
  },
  {
    name: 'pull-requests',
    scopes: EVERY_SCOPE,
    erase: (deleting, scope) => deleting.pullRequests(scope),
  },
  {
    name: 'alerts',
    scopes: EVERY_SCOPE,
    erase: (deleting, scope) => deleting.alertStates(scope),
  },
  {
    name: 'config-change-outcomes',
    scopes: ['team', 'workspace'],
    erase: (deleting, scope) => deleting.configChangeOutcomes(scope),
  },
  {
    name: 'chats',
    scopes: ['team', 'workspace'],
    erase: (deleting, scope) => deleting.chats(scope),
  },
  {
    name: 'team-run-spend',
    scopes: ['team', 'workspace'],
    erase: (deleting, scope) => deleting.teamRunSpend(scope),
  },
];

const deletionSubscriber = (
  scope: ScopeKind,
  name: string,
  erase: (scope: DeletionScope) => Promise<void>,
): DomainEventSubscriber =>
  subscribing<DeletedEvent>(
    `insights.delete-${name}-of-deleted-${scope}`,
    [DELETED[scope]],
    (event) => erase(scopeOf(event)),
    { callsOut: true },
  );

export const insightsSubscribers = (
  handlers: InsightsHandlers,
): readonly DomainEventSubscriber[] => [
  subscribing<DispatchEndedIntegrationEvent>(
    'insights.record-ended-run',
    [DISPATCH_ENDED],
    (event) => handlers.ending.ended(runEndedOf(event)),
  ),
  subscribing<RunRecordEnded>(
    'insights.watch-station-after-run',
    ['run-record.ended'],
    (event) => handlers.watching.runEnded(event),
  ),
  subscribing<RunOutcomeChanged>(
    'insights.watch-station-after-run-outcome-changed',
    ['run-record.outcome-changed'],
    (event) => handlers.watching.outcomeChanged(event),
  ),
  subscribing<PullRequestRecordClosed>(
    'insights.watch-stations-after-closed-pull-request',
    ['pull-request-record.closed'],
    (event) => handlers.watching.pullRequestClosed(event),
    { callsOut: true },
  ),
  subscribing<StationAlertFired | StationAlertResolved | StationAlertReopened>(
    'insights.follow-station-alert-inbox-request',
    ['station-alert.fired', 'station-alert.resolved', 'station-alert.reopened'],
    (event) => handlers.alerting.moved(event),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'insights.watch-stations-after-line-changed',
    [LINE_CHANGED],
    (event) => handlers.watching.lineChanged(event),
    { callsOut: true },
  ),
  subscribing<DispatchSupersededIntegrationEvent>(
    'insights.record-superseded-run',
    [DISPATCH_SUPERSEDED],
    (event) =>
      handlers.superseding.superseded(
        RunId.of(event.runId),
        WorkspaceId.of(event.workspaceId),
        nonEmpty(event.taskId) ? TaskId.of(event.taskId) : null,
        new Date(event.at),
      ),
  ),
  subscribing<ChangeCheckedIntegrationEvent>(
    'insights.record-checked-change',
    [CHANGE_CHECKED],
    (event) =>
      handlers.checking.checked(
        RunId.of(event.runId),
        WorkspaceId.of(event.workspaceId),
        nonEmpty(event.taskId) ? TaskId.of(event.taskId) : null,
        {
          repository: event.repository,
          startedAt: new Date(event.stackStartedAt),
        },
        event.passed,
        new Date(event.at),
      ),
  ),
  subscribing<TaskActedOnIntegrationEvent>(
    'insights.record-run-action',
    [TASK_ACTED_ON],
    (event) => handlers.acting.acted(event),
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'insights.record-run-usage',
    [RUN_USAGE_RECORDED],
    async (event) => {
      if (event.usage.known) {
        await handlers.recordingUsage.usageRecorded({
          runId: event.runId,
          workspaceId: event.workspaceId,
          listed: event.listed,
          ...event.usage,
        });
      }
    },
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'insights.record-chat-run-spend',
    [RUN_USAGE_RECORDED],
    async (event, record) => {
      if (event.usage.known) {
        await handlers.spendingInChats.usageRecorded(
          {
            runId: event.runId,
            workspaceId: event.workspaceId,
            requester: event.requester,
            listed: event.listed,
            ...event.usage,
          },
          record.recordedAt,
        );
      }
    },
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'insights.record-team-run-spend',
    [RUN_USAGE_RECORDED],
    async (event, record) => {
      if (event.usage.known) {
        await handlers.spendingForTeams.usageRecorded(
          {
            runId: event.runId,
            workspaceId: event.workspaceId,
            requester: event.requester,
            listed: event.listed,
            attempt: event.attempt,
            ...event.usage,
          },
          record.recordedAt,
        );
      }
    },
  ),
  subscribing<MemoriesUsedIntegrationEvent>(
    'insights.record-run-memories',
    [MEMORIES_USED],
    (event) =>
      handlers.remembering.used({
        ...event,
        memories: event.memories.map((each) => each.revision),
      }),
  ),
  subscribing<DispatchBriefedIntegrationEvent>(
    'insights.record-cut-memories',
    [DISPATCH_BRIEFED],
    (event) => handlers.remembering.briefed(event),
  ),
  subscribing<TaskPassedIntegrationEvent>(
    'insights.record-passed-run',
    [TASK_PASSED],
    (event) => handlers.passing.passed(event),
  ),
  subscribing<TaskFailedIntegrationEvent>(
    'insights.record-task-failure',
    [TASK_FAILED],
    (event) =>
      handlers.failing.failed({
        ...event,
        drivenByAPerson: event.driver === 'person',
      }),
  ),
  subscribing<TaskOpenedIntegrationEvent>(
    'insights.record-task-opening',
    [TASK_OPENED],
    (event) => handlers.recordingTaskActions.opened(event),
  ),
  subscribing<TaskAskedIntegrationEvent>(
    'insights.record-inbox-ask',
    [TASK_ASKED],
    (event) =>
      handlers.recordingTaskActions.asked({
        ...event,
        drivenByAPerson: event.driver === 'person',
        agentFirst: event.agentFirst === true,
      }),
  ),
  subscribing<TaskAskLeftToPeopleIntegrationEvent>(
    'insights.record-question-left-to-people',
    [TASK_ASK_LEFT_TO_PEOPLE],
    async ({ askedAt, ...event }) => {
      if (nonEmpty(askedAt)) {
        await handlers.recordingTaskActions.leftToPeople({ ...event, askedAt });
      }
    },
  ),
  subscribing<TaskQuestionTakenIntegrationEvent>(
    'insights.record-question-taken-by-a-person',
    [TASK_QUESTION_TAKEN],
    (event) => handlers.recordingTaskActions.taken(event),
  ),
  subscribing<TaskAnsweredByAgentIntegrationEvent>(
    'insights.record-question-answered-by-agent',
    [TASK_ANSWERED_BY_AGENT],
    (event) => handlers.recordingTaskActions.answeredByAgent(event),
  ),
  subscribing<TaskAgentAnswerCorrectedIntegrationEvent>(
    'insights.record-corrected-agent-answer',
    [TASK_AGENT_ANSWER_CORRECTED],
    (event) => handlers.recordingTaskActions.agentCorrected(event),
  ),
  subscribing<TaskAskedIntegrationEvent>(
    'insights.record-asking-run',
    [TASK_ASKED],
    (event) =>
      handlers.asking.asked({
        runId: nonEmpty(event.runId) ? RunId.of(event.runId) : null,
        workspaceId: WorkspaceId.of(event.workspaceId),
        taskId: TaskId.of(event.taskId),
        drivenByAPerson: event.driver === 'person',
        runAsked: event.runAsked,
        agentFirst: event.agentFirst === true,
      }),
  ),
  subscribing<TaskQuestionReachedPeople>(
    'insights.record-run-whose-question-reached-people',
    ['task-actions.question-reached-people'],
    (event) =>
      handlers.asking.asked({
        runId: event.runId,
        workspaceId: event.workspaceId,
        taskId: event.taskId,
        drivenByAPerson: false,
        runAsked: true,
        agentFirst: false,
      }),
  ),
  subscribing<TaskActedOnIntegrationEvent>(
    'insights.record-task-action',
    [TASK_ACTED_ON],
    (event) => handlers.recordingTaskActions.acted(event),
  ),
  subscribing<ChatStartedIntegrationEvent>(
    'insights.record-started-chat',
    [CHAT_STARTED],
    (event) => handlers.chatting.started(event),
  ),
  subscribing<PullRequestUpdatedIntegrationEvent>(
    'insights.record-seen-pull-request',
    [PULL_REQUEST_UPDATED],
    (event) =>
      handlers.recording.seen({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        observed: observedPullRequestOf(event),
      }),
  ),
  subscribing<PullRequestConflictedIntegrationEvent>(
    'insights.record-base-moved-conflict',
    [PULL_REQUEST_CONFLICTED],
    (event) =>
      handlers.recording.conflicted({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        baseMoved: event.baseMoved,
        at: new Date(event.at),
      }),
  ),
  subscribing<PullRequestPurgedIntegrationEvent>(
    'insights.delete-pull-request-purged-by-github',
    [PULL_REQUEST_PURGED],
    (event) =>
      handlers.recording.purgedByGitHub({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        updatedAt: new Date(event.updatedAt),
      }),
  ),
  subscribing<PullRequestOpenedIntegrationEvent>(
    'insights.record-pull-request-owner',
    [PULL_REQUEST_OPENED],
    (event) =>
      handlers.recording.owned({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.url),
        taskId: TaskId.of(event.taskId),
        teamId: TeamId.of(event.teamId),
        at: new Date(event.at),
      }),
  ),
  subscribing<PullRequestReviewTakenIntegrationEvent>(
    'insights.record-pull-request-review-task',
    [PULL_REQUEST_REVIEW_TAKEN],
    (event) =>
      handlers.recording.reviewed({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.url),
        taskId: TaskId.of(event.taskId),
        teamId: TeamId.of(event.teamId),
      }),
  ),
  subscribing<ChangeStackReadyIntegrationEvent>(
    'insights.record-change-shape',
    [CHANGE_STACK_READY],
    (event) =>
      handlers.shaping.shaped({
        runId: event.runId,
        taskId: event.taskId,
        workspaceId: event.workspaceId,
        shape: {
          repository: event.repository,
          stackStartedAt: new Date(event.stackStartedAt),
          changeTitles: event.changeTitles,
          changeIntents: event.changeIntents,
          at: new Date(event.at),
        },
      }),
  ),
  ...ERASED.flatMap(({ name, scopes, erase }) =>
    scopes.map((scope) =>
      deletionSubscriber(scope, name, (deleted) =>
        erase(handlers.deleting, deleted),
      ),
    ),
  ),
];
