import {
  TEAM_SKILL_KEYS,
  type TeamSkillKeysPort,
} from '@configuration/application/ports/team-skill-keys.port';
import {
  PERSON_READER,
  type PersonReaderPort,
} from '@identity/application/ports/person-reader.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import { RepairSendBacksHandler } from '@insights/application/commands/handlers/repair-send-backs.handler';
import { RepairSendBacksCommand } from '@insights/application/commands/repair-send-backs.command';
import { INSIGHTS_EVENT_MAPPERS } from '@insights/application/integration-events/insights.event-mappers';
import {
  ALERT_INBOX_REQUESTS,
  type AlertInboxRequestsPort,
} from '@insights/application/ports/alert-inbox-requests.port';
import { DEFINED_SKILLS } from '@insights/application/ports/defined-skills.port';
import { FIRST_SEEN } from '@insights/application/ports/first-seen.port';
import {
  INSIGHTS_READER,
  type InsightsReaderPort,
} from '@insights/application/ports/insights-reader.port';
import { JUDGE_CHANGES } from '@insights/application/ports/judge-changes.port';
import { LINE_HAND_OFFS } from '@insights/application/ports/line-hand-offs.port';
import { LINE_RUN_SPEND } from '@insights/application/ports/line-run-spend.port';
import {
  LINE_SETTINGS,
  type LineSettingsPort,
} from '@insights/application/ports/line-settings.port';
import { LIVE_CONFIGS } from '@insights/application/ports/live-configs.port';
import { MEMORY_USE } from '@insights/application/ports/memory-use.port';
import {
  OPEN_ALERT_STATIONS,
  type OpenAlertStationsPort,
} from '@insights/application/ports/open-alert-stations.port';
import {
  PEOPLE,
  type PeoplePort,
} from '@insights/application/ports/people.port';
import { RUN_ACCEPTANCE } from '@insights/application/ports/run-acceptance.port';
import {
  RUN_ENDING_CAUSES,
  type RunEndingsPort,
} from '@insights/application/ports/run-endings.port';
import { RUN_FACTS_REFRESH } from '@insights/application/ports/run-facts-refresh.port';
import {
  SEND_BACK_CAUSES,
  type SendBackCausesPort,
} from '@insights/application/ports/send-back-causes.port';
import {
  SENT_BACK_RUNS,
  type SentBackRunsPort,
} from '@insights/application/ports/sent-back-runs.port';
import { SETTLED_RUNS } from '@insights/application/ports/settled-runs.port';
import { STATION_CONFIG_PULL_REQUESTS } from '@insights/application/ports/station-config-pull-requests.port';
import { STATION_CONFIG_RUNS } from '@insights/application/ports/station-config-runs.port';
import {
  STATION_FACTS,
  type StationFactsPort,
} from '@insights/application/ports/station-facts.port';
import { STATION_RUN_COUNTS } from '@insights/application/ports/station-run-counts.port';
import { STATION_RUN_USAGE } from '@insights/application/ports/station-run-usage.port';
import {
  STATION_WATCH_LOCKS,
  type StationWatchLocksPort,
} from '@insights/application/ports/station-watch-locks.port';
import { STATION_WINDOW_RUNS } from '@insights/application/ports/station-window-runs.port';
import { WORK, type WorkPort } from '@insights/application/ports/work.port';
import { ListInsightsPullRequestsHandler } from '@insights/application/queries/handlers/list-insights-pull-requests.handler';
import { ListInsightsTracesHandler } from '@insights/application/queries/handlers/list-insights-traces.handler';
import { ReadInsightsAgentConfigsHandler } from '@insights/application/queries/handlers/read-insights-agent-configs.handler';
import { ReadInsightsChangesHandler } from '@insights/application/queries/handlers/read-insights-changes.handler';
import { ReadInsightsCostHandler } from '@insights/application/queries/handlers/read-insights-cost.handler';
import { ReadInsightsFlowHandler } from '@insights/application/queries/handlers/read-insights-flow.handler';
import { ReadInsightsMemoryHandler } from '@insights/application/queries/handlers/read-insights-memory.handler';
import { ReadInsightsOverviewHandler } from '@insights/application/queries/handlers/read-insights-overview.handler';
import { ReadInsightsPeopleHandler } from '@insights/application/queries/handlers/read-insights-people.handler';
import { ReadInsightsPullRequestsHandler } from '@insights/application/queries/handlers/read-insights-pull-requests.handler';
import { ReadInsightsShippingHandler } from '@insights/application/queries/handlers/read-insights-shipping.handler';
import { ReadInsightsStationsHandler } from '@insights/application/queries/handlers/read-insights-stations.handler';
import { ReadInsightsToolsHandler } from '@insights/application/queries/handlers/read-insights-tools.handler';
import { ReadStationAlertHandler } from '@insights/application/queries/handlers/read-station-alert.handler';
import { ReadStationInsightsHandler } from '@insights/application/queries/handlers/read-station-insights.handler';
import { ListInsightsPullRequestsQuery } from '@insights/application/queries/list-insights-pull-requests.query';
import { ListInsightsTracesQuery } from '@insights/application/queries/list-insights-traces.query';
import { ReadInsightsAgentConfigsQuery } from '@insights/application/queries/read-insights-agent-configs.query';
import { ReadInsightsChangesQuery } from '@insights/application/queries/read-insights-changes.query';
import { ReadInsightsCostQuery } from '@insights/application/queries/read-insights-cost.query';
import { ReadInsightsFlowQuery } from '@insights/application/queries/read-insights-flow.query';
import { ReadInsightsMemoryQuery } from '@insights/application/queries/read-insights-memory.query';
import { ReadInsightsOverviewQuery } from '@insights/application/queries/read-insights-overview.query';
import { ReadInsightsPeopleQuery } from '@insights/application/queries/read-insights-people.query';
import { ReadInsightsPullRequestsQuery } from '@insights/application/queries/read-insights-pull-requests.query';
import { ReadInsightsShippingQuery } from '@insights/application/queries/read-insights-shipping.query';
import { ReadInsightsStationsQuery } from '@insights/application/queries/read-insights-stations.query';
import { ReadInsightsToolsQuery } from '@insights/application/queries/read-insights-tools.query';
import { ReadStationAlertQuery } from '@insights/application/queries/read-station-alert.query';
import { ReadStationInsightsQuery } from '@insights/application/queries/read-station-insights.query';
import { AlertInbox } from '@insights/application/services/alert-inbox.service';
import { CheckRunFacts } from '@insights/application/services/check-run-facts.service';
import { CommentConfigChangeOutcomes } from '@insights/application/services/comment-config-change-outcomes.service';
import { DeleteInsights } from '@insights/application/services/delete-insights.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { InsightsAccess } from '@insights/application/services/insights-access.service';
import { LinkConfigChangePullRequests } from '@insights/application/services/link-config-change-pull-requests.service';
import { ProjectPullRequestFacts } from '@insights/application/services/project-pull-request-facts.service';
import { ProjectRunFacts } from '@insights/application/services/project-run-facts.service';
import { PurgeExpiredTombstones } from '@insights/application/services/purge-expired-tombstones.service';
import { RecheckOpenAlerts } from '@insights/application/services/recheck-open-alerts.service';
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
import { RemeasureConfigChangeOutcomes } from '@insights/application/services/remeasure-config-change-outcomes.service';
import { RepairSendBacks } from '@insights/application/services/repair-send-backs.service';
import { RunAcceptance } from '@insights/application/services/run-acceptance.service';
import { RunOutcomes } from '@insights/application/services/run-outcomes.service';
import { SettledRuns } from '@insights/application/services/settled-runs.service';
import { TeamPullRequests } from '@insights/application/services/team-pull-requests.service';
import { TeamScopes } from '@insights/application/services/team-scopes.service';
import { WatchStations } from '@insights/application/services/watch-stations.service';
import { AlertInboxRequests } from '@insights/infrastructure/acl/alert-inbox-requests.adapter';
import { DefinedSkills } from '@insights/infrastructure/acl/defined-skills.adapter';
import { Lines } from '@insights/infrastructure/acl/lines.adapter';
import { WorkLiveConfigs } from '@insights/infrastructure/acl/live-configs.adapter';
import { MemoryUse } from '@insights/infrastructure/acl/memory-use.adapter';
import { People } from '@insights/infrastructure/acl/people.adapter';
import { SpendSources } from '@insights/infrastructure/acl/spend-sources.adapter';
import { WorkRunOutcomes } from '@insights/infrastructure/acl/work-run-outcomes.adapter';
import { WorkSentBackRuns } from '@insights/infrastructure/acl/work-sent-back-runs.adapter';
import { Work } from '@insights/infrastructure/acl/work.adapter';
import { INSIGHTS_PAYLOAD_TYPES } from '@insights/infrastructure/events/insights-payload-types';
import { DrizzleChats } from '@insights/infrastructure/persistence/drizzle/ledgers/chats.ledger';
import { DrizzleDeletions } from '@insights/infrastructure/persistence/drizzle/ledgers/deletions.ledger';
import { DrizzleTeamRunSpend } from '@insights/infrastructure/persistence/drizzle/ledgers/team-run-spend.ledger';
import { DrizzlePullRequestFacts } from '@insights/infrastructure/persistence/drizzle/projections/pull-request-facts.projection';
import { DrizzleRunFacts } from '@insights/infrastructure/persistence/drizzle/projections/run-facts.projection';
import { DrizzleFirstSeen } from '@insights/infrastructure/persistence/drizzle/readers/first-seen.reader';
import { DrizzleInsightsReader } from '@insights/infrastructure/persistence/drizzle/readers/insights.reader';
import { DrizzleLineHandOffs } from '@insights/infrastructure/persistence/drizzle/readers/line-hand-offs.reader';
import { DrizzleLineRunSpend } from '@insights/infrastructure/persistence/drizzle/readers/line-run-spend.reader';
import { DrizzleOpenAlertStations } from '@insights/infrastructure/persistence/drizzle/readers/open-alert-stations.reader';
import { DrizzleStationConfigRuns } from '@insights/infrastructure/persistence/drizzle/readers/station-config-runs.reader';
import { DrizzleStationFacts } from '@insights/infrastructure/persistence/drizzle/readers/station-facts.reader';
import { DrizzleStationRunCounts } from '@insights/infrastructure/persistence/drizzle/readers/station-run-counts.reader';
import { DrizzleStationRunUsage } from '@insights/infrastructure/persistence/drizzle/readers/station-run-usage.reader';
import { DrizzleStationWindowRuns } from '@insights/infrastructure/persistence/drizzle/readers/station-window-runs.reader';
import { DrizzleConfigChangeOutcomeCommentRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome-comment.repository';
import { DrizzleConfigChangeOutcomeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome.repository';
import { DrizzlePullRequestRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/pull-request-record.repository';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import { DrizzleStationAlertStateRepository } from '@insights/infrastructure/persistence/drizzle/repositories/station-alert-state.repository';
import { DrizzleTaskActionsRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-actions.repository';
import { DrizzleTaskChangeShapeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-change-shape.repository';
import { DrizzleTaskFailuresRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-failures.repository';
import { DrizzleStationWatchLocks } from '@insights/infrastructure/persistence/drizzle/station-watch-locks';
import { insightsProjections } from '@insights/presentation/events/insights.projections';
import { insightsSubscribers } from '@insights/presentation/events/insights.subscribers';
import { AdminSendBacksController } from '@insights/presentation/http/controllers/admin-send-backs.controller';
import { StationInsightsController } from '@insights/presentation/http/controllers/station-insights.controller';
import { TeamInsightsController } from '@insights/presentation/http/controllers/team-insights.controller';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import {
  TEAM_MEMORY_USE,
  type TeamMemoryUsePort,
} from '@memory/application/ports/team-memory-use.port';
import type { Provider, Type } from '@nestjs/common';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { PendingJobWorker } from '@platform/workers/pending-job.worker';
import {
  RUN_REQUESTER_PURPOSES,
  type RunRequesterPurposesPort,
} from '@runs/application/ports/run-requester-labels.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import {
  ENTRIES_APART,
  type EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import {
  CHAT_RUNS,
  type ChatRunsPort,
} from '@work/application/ports/chat-runs.port';
import {
  INBOX_REQUESTS,
  type InboxRequestsPort,
} from '@work/application/ports/inbox-requests.port';
import { RUN_RESULTS } from '@work/application/ports/run-results.port';
import {
  SENT_BACK_RUNS as WORK_SENT_BACK_RUNS,
  type SentBackRunsPort as WorkSentBackRunsPort,
} from '@work/application/ports/sent-back-runs.port';
import {
  STATION_CONFIG_CANDIDATES,
  type StationConfigCandidatesPort,
} from '@work/application/ports/station-config-candidates.port';
import {
  STATION_RUNS,
  type StationRunsPort,
} from '@work/application/ports/station-runs.port';

const INSIGHTS_EVENTS = Symbol('INSIGHTS_EVENTS');

export const INSIGHTS_CONTROLLERS: readonly Type[] = [
  StationInsightsController,
  TeamInsightsController,
  AdminSendBacksController,
];

export const INSIGHTS_PROVIDERS: readonly Provider[] = [
  {
    provide: WORK,
    inject: [STATION_RUNS, CHAT_RUNS, LOGGER],
    useFactory: (
      stations: StationRunsPort,
      chats: ChatRunsPort,
      logger: LoggerPort,
    ) => new Work(stations, chats, logger),
  },
  {
    provide: LIVE_CONFIGS,
    inject: [STATION_CONFIG_CANDIDATES],
    useFactory: (candidates: StationConfigCandidatesPort) =>
      new WorkLiveConfigs(candidates),
  },
  {
    provide: DEFINED_SKILLS,
    inject: [TEAM_SKILL_KEYS],
    useFactory: (skills: TeamSkillKeysPort) => new DefinedSkills(skills),
  },
  {
    provide: LINE_SETTINGS,
    inject: [LINES, LOGGER],
    useFactory: (lines: LinesPort, logger: LoggerPort) =>
      new Lines(lines, logger),
  },
  {
    provide: PEOPLE,
    inject: [WORKSPACE_ACCESS, PERSON_READER],
    useFactory: (access: WorkspaceAccessPort, people: PersonReaderPort) =>
      new People(access, people),
  },
  {
    provide: ALERT_INBOX_REQUESTS,
    inject: [INBOX_REQUESTS],
    useFactory: (inboxRequests: InboxRequestsPort) =>
      new AlertInboxRequests(inboxRequests),
  },
  {
    provide: MEMORY_USE,
    inject: [TEAM_MEMORY_USE],
    useFactory: (memory: TeamMemoryUsePort) => new MemoryUse(memory),
  },
  DrizzleRunFacts,
  DrizzlePullRequestFacts,
  DrizzleStationFacts,
  { provide: STATION_FACTS, useExisting: DrizzleStationFacts },
  DrizzleRunRecordRepository,
  DrizzleTaskActionsRepository,
  DrizzleTaskFailuresRepository,
  DrizzleChats,
  DrizzleTeamRunSpend,
  DrizzlePullRequestRecordRepository,
  DrizzleTaskChangeShapeRepository,
  DrizzleStationAlertStateRepository,
  DrizzleFirstSeen,
  DrizzleDeletions,
  {
    provide: FactRecorder,
    inject: [DrizzleDeletions],
    useFactory: (deletions: DrizzleDeletions) => new FactRecorder(deletions),
  },
  { provide: FIRST_SEEN, useExisting: DrizzleFirstSeen },
  DrizzleInsightsReader,
  { provide: INSIGHTS_READER, useExisting: DrizzleInsightsReader },
  {
    provide: InsightsAccess,
    inject: [PEOPLE],
    useFactory: (people: PeoplePort) => new InsightsAccess(people),
  },
  {
    provide: RUN_RESULTS,
    inject: [STATION_FACTS],
    useFactory: (facts: StationFactsPort) =>
      new WorkRunOutcomes(new RunOutcomes(facts)),
  },
  {
    provide: TeamScopes,
    inject: [InsightsAccess, CLOCK],
    useFactory: (access: InsightsAccess, clock: ClockPort) =>
      new TeamScopes(access, clock),
  },
  ...bindQueryHandler(ReadInsightsChangesQuery, ReadInsightsChangesHandler, [
    TeamScopes,
    INSIGHTS_READER,
    WORK,
    JUDGE_CHANGES,
  ]),
  ...bindQueryHandler(
    ReadInsightsAgentConfigsQuery,
    ReadInsightsAgentConfigsHandler,
    [TeamScopes, INSIGHTS_READER],
  ),
  ...bindQueryHandler(ReadInsightsMemoryQuery, ReadInsightsMemoryHandler, [
    TeamScopes,
    INSIGHTS_READER,
    MEMORY_USE,
  ]),
  ...bindQueryHandler(ReadStationAlertQuery, ReadStationAlertHandler, [
    InsightsAccess,
    STATION_FACTS,
    CLOCK,
  ]),
  { provide: STATION_WATCH_LOCKS, useClass: DrizzleStationWatchLocks },
  {
    provide: WatchStations,
    inject: [
      LINE_SETTINGS,
      STATION_FACTS,
      DrizzleStationAlertStateRepository,
      FactRecorder,
      TRANSACTION,
      ID_GENERATOR,
      CLOCK,
      STATION_WATCH_LOCKS,
    ],
    useFactory: (
      lines: LineSettingsPort,
      facts: StationFactsPort,
      alertStates: DrizzleStationAlertStateRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      locks: StationWatchLocksPort,
    ) =>
      new WatchStations(
        lines,
        { facts, alertStates, locks },
        recorder,
        transaction,
        ids,
        clock,
      ),
  },
  {
    provide: AlertInbox,
    inject: [ALERT_INBOX_REQUESTS, DrizzleStationAlertStateRepository],
    useFactory: (
      inboxRequests: AlertInboxRequestsPort,
      alertStates: DrizzleStationAlertStateRepository,
    ) => new AlertInbox(inboxRequests, alertStates),
  },
  ...bindQueryHandler(ReadInsightsOverviewQuery, ReadInsightsOverviewHandler, [
    TeamScopes,
    INSIGHTS_READER,
    PEOPLE,
  ]),
  ...bindQueryHandler(ReadInsightsFlowQuery, ReadInsightsFlowHandler, [
    TeamScopes,
    INSIGHTS_READER,
  ]),
  ...bindQueryHandler(ReadInsightsStationsQuery, ReadInsightsStationsHandler, [
    TeamScopes,
    INSIGHTS_READER,
  ]),
  ...bindQueryHandler(ReadInsightsPeopleQuery, ReadInsightsPeopleHandler, [
    TeamScopes,
    INSIGHTS_READER,
    FIRST_SEEN,
    PEOPLE,
  ]),
  ...bindQueryHandler(ReadInsightsCostQuery, ReadInsightsCostHandler, [
    TeamScopes,
    INSIGHTS_READER,
  ]),
  ...bindQueryHandler(ReadInsightsToolsQuery, ReadInsightsToolsHandler, [
    TeamScopes,
    INSIGHTS_READER,
    DEFINED_SKILLS,
  ]),
  {
    provide: TeamPullRequests,
    inject: [TeamScopes, LINE_SETTINGS, INSIGHTS_READER],
    useFactory: (
      scopes: TeamScopes,
      lines: LineSettingsPort,
      reader: InsightsReaderPort,
    ) => new TeamPullRequests(scopes, lines, reader),
  },
  ...bindQueryHandler(
    ReadInsightsPullRequestsQuery,
    ReadInsightsPullRequestsHandler,
    [TeamPullRequests],
  ),
  ...bindQueryHandler(ReadInsightsShippingQuery, ReadInsightsShippingHandler, [
    TeamPullRequests,
  ]),
  ...bindQueryHandler(
    ListInsightsPullRequestsQuery,
    ListInsightsPullRequestsHandler,
    [TeamPullRequests],
  ),
  ...bindQueryHandler(ListInsightsTracesQuery, ListInsightsTracesHandler, [
    InsightsAccess,
    INSIGHTS_READER,
    PEOPLE,
    WORK,
    CLOCK,
  ]),
  ...bindQueryHandler(ReadStationInsightsQuery, ReadStationInsightsHandler, [
    InsightsAccess,
    STATION_FACTS,
    STATION_CONFIG_PULL_REQUESTS,
    WORK,
    LIVE_CONFIGS,
  ]),
  { provide: STATION_RUN_COUNTS, useClass: DrizzleStationRunCounts },
  { provide: STATION_CONFIG_RUNS, useClass: DrizzleStationConfigRuns },
  { provide: LINE_RUN_SPEND, useClass: DrizzleLineRunSpend },
  { provide: STATION_RUN_USAGE, useClass: DrizzleStationRunUsage },
  { provide: STATION_WINDOW_RUNS, useClass: DrizzleStationWindowRuns },
  { provide: OPEN_ALERT_STATIONS, useClass: DrizzleOpenAlertStations },
  { provide: LINE_HAND_OFFS, useClass: DrizzleLineHandOffs },
  {
    provide: RUN_ACCEPTANCE,
    inject: [STATION_FACTS, ProjectRunFacts],
    useFactory: (facts: StationFactsPort, projection: ProjectRunFacts) =>
      new RunAcceptance(facts, projection),
  },
  {
    provide: SETTLED_RUNS,
    inject: [STATION_FACTS, CLOCK],
    useFactory: (facts: StationFactsPort, clock: ClockPort) =>
      new SettledRuns(facts, clock),
  },
  {
    provide: PurgeExpiredTombstones,
    inject: [DrizzlePullRequestRecordRepository, TRANSACTION, CLOCK],
    useFactory: (
      records: DrizzlePullRequestRecordRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new PurgeExpiredTombstones(records, transaction, clock),
  },
  {
    provide: RecheckOpenAlerts,
    inject: [OPEN_ALERT_STATIONS, WatchStations, CLOCK, LOGGER],
    useFactory: (
      stations: OpenAlertStationsPort,
      watching: WatchStations,
      clock: ClockPort,
      logger: LoggerPort,
    ) => new RecheckOpenAlerts(stations, watching, clock, logger),
  },
  {
    provide: ProjectRunFacts,
    inject: [
      DrizzleRunRecordRepository,
      DrizzleTaskActionsRepository,
      DrizzlePullRequestRecordRepository,
      DrizzleRunFacts,
      RUN_ENDING_CAUSES,
      SEND_BACK_CAUSES,
      TRANSACTION,
    ],
    useFactory: (
      records: DrizzleRunRecordRepository,
      taskActions: DrizzleTaskActionsRepository,
      pullRequests: DrizzlePullRequestRecordRepository,
      facts: DrizzleRunFacts,
      endings: RunEndingsPort,
      sendBacks: SendBackCausesPort,
      transaction: TransactionPort,
    ) =>
      new ProjectRunFacts(
        records,
        taskActions,
        pullRequests,
        facts,
        endings,
        sendBacks,
        transaction,
      ),
  },
  { provide: RUN_FACTS_REFRESH, useExisting: ProjectRunFacts },
  {
    provide: ProjectPullRequestFacts,
    inject: [
      DrizzlePullRequestRecordRepository,
      DrizzleTaskChangeShapeRepository,
      DrizzlePullRequestFacts,
      TRANSACTION,
    ],
    useFactory: (
      pullRequests: DrizzlePullRequestRecordRepository,
      shapes: DrizzleTaskChangeShapeRepository,
      facts: DrizzlePullRequestFacts,
      transaction: TransactionPort,
    ) => new ProjectPullRequestFacts(pullRequests, shapes, facts, transaction),
  },
  {
    provide: CheckRunFacts,
    inject: [ProjectRunFacts, CLOCK, LOGGER, ENTRIES_APART],
    useFactory: (
      facts: ProjectRunFacts,
      clock: ClockPort,
      logger: LoggerPort,
      apart: EntriesApartOf,
    ) => new CheckRunFacts(facts, clock, logger, apart),
  },
  {
    provide: PendingJobWorker,
    inject: [
      PurgeExpiredTombstones,
      RecheckOpenAlerts,
      CheckRunFacts,
      LinkConfigChangePullRequests,
      RemeasureConfigChangeOutcomes,
      CommentConfigChangeOutcomes,
      LOGGER,
    ],
    useFactory: (
      tombstones: PurgeExpiredTombstones,
      openAlerts: RecheckOpenAlerts,
      facts: CheckRunFacts,
      pullRequestLinks: LinkConfigChangePullRequests,
      remeasures: RemeasureConfigChangeOutcomes,
      comments: CommentConfigChangeOutcomes,
      logger: LoggerPort,
    ) =>
      new PendingJobWorker(
        [tombstones, openAlerts, facts, pullRequestLinks, remeasures, comments],
        logger,
      ),
  },
  {
    provide: SENT_BACK_RUNS,
    inject: [WORK_SENT_BACK_RUNS],
    useFactory: (work: WorkSentBackRunsPort) => new WorkSentBackRuns(work),
  },
  {
    provide: RepairSendBacks,
    inject: [
      DrizzleTaskActionsRepository,
      DrizzleRunRecordRepository,
      SENT_BACK_RUNS,
      TRANSACTION,
    ],
    useFactory: (
      taskActions: DrizzleTaskActionsRepository,
      records: DrizzleRunRecordRepository,
      sentBackRuns: SentBackRunsPort,
      transaction: TransactionPort,
    ) => new RepairSendBacks(taskActions, records, sentBackRuns, transaction),
  },
  ...bindCommandHandler(RepairSendBacksCommand, RepairSendBacksHandler, [
    RepairSendBacks,
  ]),
  {
    provide: RecordRunEnding,
    inject: [WORK, DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      work: WorkPort,
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordRunEnding(work, records, recorder, transaction),
  },
  {
    provide: RecordSupersededRun,
    inject: [DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordSupersededRun(records, recorder, transaction),
  },
  {
    provide: RecordChangeChecks,
    inject: [DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordChangeChecks(records, recorder, transaction),
  },
  {
    provide: RecordAskingRun,
    inject: [DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordAskingRun(records, recorder, transaction),
  },
  {
    provide: RecordRunAction,
    inject: [WORK, DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      work: WorkPort,
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordRunAction(work, records, recorder, transaction),
  },
  {
    provide: RecordRunUsageSummary,
    inject: [WORK, DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      work: WorkPort,
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordRunUsageSummary(work, records, recorder, transaction),
  },
  {
    provide: RecordRunMemories,
    inject: [WORK, DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      work: WorkPort,
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordRunMemories(work, records, recorder, transaction),
  },
  {
    provide: RecordStationPass,
    inject: [DrizzleRunRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      records: DrizzleRunRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordStationPass(records, recorder, transaction),
  },
  {
    provide: RecordTaskFailure,
    inject: [DrizzleTaskFailuresRepository, FactRecorder, TRANSACTION],
    useFactory: (
      failures: DrizzleTaskFailuresRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordTaskFailure(failures, recorder, transaction),
  },
  {
    provide: RecordTaskAction,
    inject: [DrizzleTaskActionsRepository, FactRecorder, TRANSACTION],
    useFactory: (
      taskActions: DrizzleTaskActionsRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordTaskAction(taskActions, recorder, transaction),
  },
  {
    provide: RecordChat,
    inject: [DrizzleChats, DrizzleDeletions, TRANSACTION],
    useFactory: (
      chats: DrizzleChats,
      deletions: DrizzleDeletions,
      transaction: TransactionPort,
    ) => new RecordChat(chats, deletions, transaction),
  },
  {
    provide: RecordChatSpend,
    inject: [WORK, DrizzleChats, DrizzleDeletions, TRANSACTION],
    useFactory: (
      work: WorkPort,
      chats: DrizzleChats,
      deletions: DrizzleDeletions,
      transaction: TransactionPort,
    ) => new RecordChatSpend(work, chats, deletions, transaction),
  },
  {
    provide: SpendSources,
    inject: [RUN_REQUESTER_PURPOSES],
    useFactory: (purposes: RunRequesterPurposesPort) =>
      new SpendSources(purposes),
  },
  {
    provide: RecordTeamRunSpend,
    inject: [SpendSources, DrizzleTeamRunSpend, DrizzleDeletions, TRANSACTION],
    useFactory: (
      sources: SpendSources,
      spending: DrizzleTeamRunSpend,
      deletions: DrizzleDeletions,
      transaction: TransactionPort,
    ) => new RecordTeamRunSpend(sources, spending, deletions, transaction),
  },
  {
    provide: RecordPullRequests,
    inject: [DrizzlePullRequestRecordRepository, FactRecorder, TRANSACTION],
    useFactory: (
      records: DrizzlePullRequestRecordRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordPullRequests(records, recorder, transaction),
  },
  {
    provide: RecordChangeShape,
    inject: [WORK, DrizzleTaskChangeShapeRepository, FactRecorder, TRANSACTION],
    useFactory: (
      work: WorkPort,
      shapes: DrizzleTaskChangeShapeRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
    ) => new RecordChangeShape(work, shapes, recorder, transaction),
  },
  {
    provide: DeleteInsights,
    inject: [
      DrizzleRunRecordRepository,
      DrizzleTaskActionsRepository,
      DrizzleTaskFailuresRepository,
      DrizzleTaskChangeShapeRepository,
      DrizzlePullRequestRecordRepository,
      DrizzleStationAlertStateRepository,
      DrizzleChats,
      DrizzleTeamRunSpend,
      DrizzleConfigChangeOutcomeRepository,
      DrizzleConfigChangeOutcomeCommentRepository,
      DrizzleDeletions,
      TRANSACTION,
    ],
    useFactory: (
      records: DrizzleRunRecordRepository,
      taskActions: DrizzleTaskActionsRepository,
      failures: DrizzleTaskFailuresRepository,
      shapes: DrizzleTaskChangeShapeRepository,
      pullRequests: DrizzlePullRequestRecordRepository,
      alertStates: DrizzleStationAlertStateRepository,
      chats: DrizzleChats,
      teamRunSpend: DrizzleTeamRunSpend,
      outcomes: DrizzleConfigChangeOutcomeRepository,
      outcomeComments: DrizzleConfigChangeOutcomeCommentRepository,
      deletions: DrizzleDeletions,
      transaction: TransactionPort,
    ) =>
      new DeleteInsights(
        {
          records,
          taskActions,
          failures,
          shapes,
          pullRequests,
          alertStates,
          chats,
          teamRunSpend,
          outcomes,
          outcomeComments,
        },
        deletions,
        transaction,
      ),
  },
  {
    provide: INSIGHTS_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      EventSubscribers,
      EventProjections,
      ProjectRunFacts,
      ProjectPullRequestFacts,
      RecordRunEnding,
      RecordSupersededRun,
      RecordChangeChecks,
      RecordAskingRun,
      RecordRunAction,
      DeleteInsights,
      RecordRunUsageSummary,
      RecordRunMemories,
      RecordStationPass,
      RecordTaskFailure,
      RecordTaskAction,
      RecordChat,
      RecordChatSpend,
      RecordTeamRunSpend,
      RecordPullRequests,
      RecordChangeShape,
      WatchStations,
      AlertInbox,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      subscribers: EventSubscribers,
      projections: EventProjections,
      runFacts: ProjectRunFacts,
      pullRequestFacts: ProjectPullRequestFacts,
      ending: RecordRunEnding,
      superseding: RecordSupersededRun,
      checking: RecordChangeChecks,
      asking: RecordAskingRun,
      acting: RecordRunAction,
      deleting: DeleteInsights,
      recordingUsage: RecordRunUsageSummary,
      remembering: RecordRunMemories,
      passing: RecordStationPass,
      failing: RecordTaskFailure,
      recordingTaskActions: RecordTaskAction,
      chatting: RecordChat,
      spendingInChats: RecordChatSpend,
      spendingForTeams: RecordTeamRunSpend,
      recording: RecordPullRequests,
      shaping: RecordChangeShape,
      watching: WatchStations,
      alerting: AlertInbox,
    ) => {
      types.register('insights', INSIGHTS_PAYLOAD_TYPES);
      mappers.register(INSIGHTS_EVENT_MAPPERS);
      projections.register(insightsProjections(runFacts, pullRequestFacts));
      subscribers.register(
        insightsSubscribers({
          ending,
          superseding,
          checking,
          asking,
          acting,
          deleting,
          recordingUsage,
          remembering,
          passing,
          failing,
          recordingTaskActions,
          chatting,
          spendingInChats,
          spendingForTeams,
          recording,
          shaping,
          watching,
          alerting,
        }),
      );
      return true;
    },
  },
];
