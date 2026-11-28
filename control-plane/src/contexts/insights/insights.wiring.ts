import {
  ASSIST_SESSION_LABELS,
  type AssistSessionLabelsPort,
} from '@assist/application/ports/assist-session-labels.port';
import {
  ASSIST_SESSIONS,
  type AssistSessionsPort,
} from '@assist/application/ports/assist-sessions.port';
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
import { INSIGHTS_EVENT_MAPPERS } from '@insights/application/integration-events/insights.event-mappers';
import {
  ALERT_INBOX_REQUESTS,
  type AlertInboxRequestsPort,
} from '@insights/application/ports/alert-inbox-requests.port';
import { CHANGE_JUDGMENTS } from '@insights/application/ports/change-judgments.port';
import { DEFINED_SKILLS } from '@insights/application/ports/defined-skills.port';
import {
  EVIDENCE,
  type EvidencePort,
} from '@insights/application/ports/evidence.port';
import { FIRST_SEEN } from '@insights/application/ports/first-seen.port';
import {
  INSIGHTS_READER,
  type InsightsReaderPort,
} from '@insights/application/ports/insights-reader.port';
import { JUDGE, type JudgePort } from '@insights/application/ports/judge.port';
import {
  LINE_SETTINGS,
  type LineSettingsPort,
} from '@insights/application/ports/line-settings.port';
import { MEMORY_USE } from '@insights/application/ports/memory-use.port';
import { PAIR_JUDGMENTS } from '@insights/application/ports/pair-judgments.port';
import {
  PEOPLE,
  type PeoplePort,
} from '@insights/application/ports/people.port';
import { RUN_ACCEPTANCE } from '@insights/application/ports/run-acceptance.port';
import {
  SIDE_BY_SIDE_JUDGE,
  type SideBySideJudgePort,
} from '@insights/application/ports/side-by-side-judge.port';
import { STATION_CONFIG_PULL_REQUESTS } from '@insights/application/ports/station-config-pull-requests.port';
import {
  STATION_FACTS,
  type StationFactsPort,
} from '@insights/application/ports/station-facts.port';
import { STATION_JUDGE_CALIBRATIONS } from '@insights/application/ports/station-judge-calibrations.port';
import {
  STATION_JUDGES,
  type StationJudgesPort,
} from '@insights/application/ports/station-judges.port';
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
import { ReadRunScoresHandler } from '@insights/application/queries/handlers/read-run-scores.handler';
import { ReadStationAlertHandler } from '@insights/application/queries/handlers/read-station-alert.handler';
import { ReadStationInsightsHandler } from '@insights/application/queries/handlers/read-station-insights.handler';
import { ReadStationJudgeHandler } from '@insights/application/queries/handlers/read-station-judge.handler';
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
import { ReadRunScoresQuery } from '@insights/application/queries/read-run-scores.query';
import { ReadStationAlertQuery } from '@insights/application/queries/read-station-alert.query';
import { ReadStationInsightsQuery } from '@insights/application/queries/read-station-insights.query';
import { ReadStationJudgeQuery } from '@insights/application/queries/read-station-judge.query';
import { AlertInbox } from '@insights/application/services/alert-inbox.service';
import { ChangeJudgments } from '@insights/application/services/change-judgments.service';
import { CheckRunFacts } from '@insights/application/services/check-run-facts.service';
import { DeleteInsights } from '@insights/application/services/delete-insights.service';
import { EndOverdueClaimsRevisions } from '@insights/application/services/end-overdue-claims-revisions.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { InsightsAccess } from '@insights/application/services/insights-access.service';
import { PairJudgments } from '@insights/application/services/pair-judgments.service';
import { ProjectPullRequestFacts } from '@insights/application/services/project-pull-request-facts.service';
import { ProjectRunFacts } from '@insights/application/services/project-run-facts.service';
import { PurgeExpiredTombstones } from '@insights/application/services/purge-expired-tombstones.service';
import { QualifiedJudges } from '@insights/application/services/qualified-judges.service';
import { RecheckJudgeDisagreements } from '@insights/application/services/recheck-judge-disagreements.service';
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
import { RunAcceptance } from '@insights/application/services/run-acceptance.service';
import { RunOutcomes } from '@insights/application/services/run-outcomes.service';
import { RunScoresViews } from '@insights/application/services/run-scores-views.service';
import { StationJudgeCalibrations } from '@insights/application/services/station-judge-calibrations.service';
import { StationJudgeReports } from '@insights/application/services/station-judge-reports.service';
import { TeamPullRequests } from '@insights/application/services/team-pull-requests.service';
import { TeamScopes } from '@insights/application/services/team-scopes.service';
import { WatchStations } from '@insights/application/services/watch-stations.service';
import { WorkClaimsRevisions } from '@insights/application/services/work-claims-revisions.service';
import { WorkClaimsSources } from '@insights/application/services/work-claims-sources.service';
import { WorkJudgings } from '@insights/application/services/work-judgings.service';
import { AlertInboxRequests } from '@insights/infrastructure/acl/alert-inbox-requests.adapter';
import { InsightsSessionLabels } from '@insights/infrastructure/acl/assist-session-labels';
import { DefinedSkills } from '@insights/infrastructure/acl/defined-skills.adapter';
import { Evidence } from '@insights/infrastructure/acl/evidence.adapter';
import { Lines } from '@insights/infrastructure/acl/lines.adapter';
import { MemoryUse } from '@insights/infrastructure/acl/memory-use.adapter';
import { People } from '@insights/infrastructure/acl/people.adapter';
import { RunEndings } from '@insights/infrastructure/acl/run-endings.adapter';
import { StationJudges } from '@insights/infrastructure/acl/station-judges.adapter';
import { WorkRunOutcomes } from '@insights/infrastructure/acl/work-run-outcomes.adapter';
import { Work } from '@insights/infrastructure/acl/work.adapter';
import { INSIGHTS_PAYLOAD_TYPES } from '@insights/infrastructure/events/insights-payload-types';
import { AssistJudge } from '@insights/infrastructure/judging/assist-judge';
import { AssistSideBySideJudge } from '@insights/infrastructure/judging/assist-side-by-side-judge';
import { DrizzleChats } from '@insights/infrastructure/persistence/drizzle/ledgers/chats.ledger';
import { DrizzleDeletions } from '@insights/infrastructure/persistence/drizzle/ledgers/deletions.ledger';
import { DrizzlePullRequestFacts } from '@insights/infrastructure/persistence/drizzle/projections/pull-request-facts.projection';
import { DrizzleRunFacts } from '@insights/infrastructure/persistence/drizzle/projections/run-facts.projection';
import { DrizzleFirstSeen } from '@insights/infrastructure/persistence/drizzle/readers/first-seen.reader';
import { DrizzleInsightsReader } from '@insights/infrastructure/persistence/drizzle/readers/insights.reader';
import { DrizzleStationFacts } from '@insights/infrastructure/persistence/drizzle/readers/station-facts.reader';
import { DrizzleClaimsRevisionRepository } from '@insights/infrastructure/persistence/drizzle/repositories/claims-revision.repository';
import { DrizzleClaimsSourceRepository } from '@insights/infrastructure/persistence/drizzle/repositories/claims-source.repository';
import { DrizzleJudgeDisagreementRepository } from '@insights/infrastructure/persistence/drizzle/repositories/judge-disagreement.repository';
import { DrizzleJudgingRepository } from '@insights/infrastructure/persistence/drizzle/repositories/judging.repository';
import { DrizzlePullRequestRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/pull-request-record.repository';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import { DrizzleScoreRepository } from '@insights/infrastructure/persistence/drizzle/repositories/score.repository';
import { DrizzleStationAlertStateRepository } from '@insights/infrastructure/persistence/drizzle/repositories/station-alert-state.repository';
import { DrizzleTaskActionsRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-actions.repository';
import { DrizzleTaskChangeShapeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-change-shape.repository';
import { DrizzleTaskFailuresRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-failures.repository';
import { insightsProjections } from '@insights/presentation/events/insights.projections';
import { insightsSubscribers } from '@insights/presentation/events/insights.subscribers';
import { RunScoresController } from '@insights/presentation/http/controllers/run-scores.controller';
import { StationInsightsController } from '@insights/presentation/http/controllers/station-insights.controller';
import { StationJudgeController } from '@insights/presentation/http/controllers/station-judge.controller';
import { TeamInsightsController } from '@insights/presentation/http/controllers/team-insights.controller';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import {
  TEAM_MEMORY_USE,
  type TeamMemoryUsePort,
} from '@memory/application/ports/team-memory-use.port';
import type { Provider, Type } from '@nestjs/common';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { PendingJobWorker } from '@platform/workers/pending-job.worker';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  TELEMETRY,
  type TelemetryPort,
} from '@shared-kernel/application/ports/telemetry.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import {
  CHAT_RUNS,
  type ChatRunsPort,
} from '@work/application/ports/chat-runs.port';
import {
  INBOX_REQUESTS,
  type InboxRequestsPort,
} from '@work/application/ports/inbox-requests.port';
import {
  RUN_EVIDENCE,
  type RunEvidencePort,
} from '@work/application/ports/run-evidence.port';
import { RUN_RESULTS } from '@work/application/ports/run-results.port';
import {
  STATION_RUNS,
  type StationRunsPort,
} from '@work/application/ports/station-runs.port';

const INSIGHTS_EVENTS = Symbol('INSIGHTS_EVENTS');

/** Registers the result schemas of the judge, pair-judge and claims assist sessions. */

export const INSIGHTS_CONTROLLERS: readonly Type[] = [
  StationInsightsController,
  StationJudgeController,
  RunScoresController,
  TeamInsightsController,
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
    provide: EVIDENCE,
    inject: [RUN_EVIDENCE],
    useFactory: (runs: RunEvidencePort) => new Evidence(runs),
  },
  {
    provide: STATION_JUDGES,
    inject: [LINES],
    useFactory: (lines: LinesPort) => new StationJudges(lines),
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
  {
    provide: InsightsSessionLabels,
    inject: [ASSIST_SESSION_LABELS],
    useFactory: (labels: AssistSessionLabelsPort) => {
      const source = new InsightsSessionLabels();

      labels.register(source);

      return source;
    },
  },
  {
    provide: JUDGE,
    inject: [ASSIST_SESSIONS],
    useFactory: (sessions: AssistSessionsPort) => new AssistJudge(sessions),
  },
  {
    provide: SIDE_BY_SIDE_JUDGE,
    inject: [ASSIST_SESSIONS],
    useFactory: (sessions: AssistSessionsPort) =>
      new AssistSideBySideJudge(sessions),
  },
  DrizzleRunFacts,
  DrizzlePullRequestFacts,
  DrizzleStationFacts,
  { provide: STATION_FACTS, useExisting: DrizzleStationFacts },
  DrizzleRunRecordRepository,
  DrizzleJudgingRepository,
  DrizzleScoreRepository,
  DrizzleTaskActionsRepository,
  DrizzleTaskFailuresRepository,
  DrizzleChats,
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
    provide: StationJudgeReports,
    inject: [STATION_JUDGES, STATION_FACTS],
    useFactory: (judges: StationJudgesPort, facts: StationFactsPort) =>
      new StationJudgeReports(judges, facts),
  },
  {
    provide: RunScoresViews,
    inject: [STATION_FACTS, StationJudgeReports],
    useFactory: (facts: StationFactsPort, reports: StationJudgeReports) =>
      new RunScoresViews(facts, reports),
  },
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
  {
    provide: QualifiedJudges,
    inject: [StationJudgeReports],
    useFactory: (judges: StationJudgeReports) => new QualifiedJudges(judges),
  },
  ...bindQueryHandler(ReadInsightsChangesQuery, ReadInsightsChangesHandler, [
    TeamScopes,
    INSIGHTS_READER,
    QualifiedJudges,
    WORK,
  ]),
  ...bindQueryHandler(
    ReadInsightsAgentConfigsQuery,
    ReadInsightsAgentConfigsHandler,
    [TeamScopes, INSIGHTS_READER, QualifiedJudges],
  ),
  ...bindQueryHandler(ReadInsightsMemoryQuery, ReadInsightsMemoryHandler, [
    TeamScopes,
    INSIGHTS_READER,
    MEMORY_USE,
    PEOPLE,
  ]),
  ...bindQueryHandler(ReadStationAlertQuery, ReadStationAlertHandler, [
    InsightsAccess,
    STATION_FACTS,
    CLOCK,
  ]),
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
    ],
    useFactory: (
      lines: LineSettingsPort,
      facts: StationFactsPort,
      alertStates: DrizzleStationAlertStateRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) =>
      new WatchStations(
        lines,
        { facts, alertStates },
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
  ]),
  ...bindQueryHandler(ReadStationJudgeQuery, ReadStationJudgeHandler, [
    InsightsAccess,
    StationJudgeReports,
    DrizzleClaimsSourceRepository,
  ]),
  ...bindQueryHandler(ReadRunScoresQuery, ReadRunScoresHandler, [
    InsightsAccess,
    RunScoresViews,
  ]),
  {
    provide: RequestJudging,
    inject: [
      WORK,
      EVIDENCE,
      STATION_JUDGES,
      DrizzleJudgingRepository,
      FactRecorder,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      work: WorkPort,
      evidence: EvidencePort,
      judges: StationJudgesPort,
      judgings: DrizzleJudgingRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new RequestJudging(
        work,
        evidence,
        judges,
        judgings,
        recorder,
        transaction,
        clock,
      ),
  },
  {
    provide: WorkJudgings,
    inject: [
      DrizzleJudgingRepository,
      EVIDENCE,
      JUDGE,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      judgings: DrizzleJudgingRepository,
      evidence: EvidencePort,
      judge: JudgePort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new WorkJudgings(
        judgings,
        evidence,
        judge,
        clock,
        transaction,
        logger,
        reports,
        telemetry,
      ),
  },
  {
    provide: CHANGE_JUDGMENTS,
    inject: [EVIDENCE, JUDGE],
    useFactory: (evidence: EvidencePort, judge: JudgePort) =>
      new ChangeJudgments(evidence, judge),
  },
  {
    provide: PAIR_JUDGMENTS,
    inject: [EVIDENCE, SIDE_BY_SIDE_JUDGE],
    useFactory: (evidence: EvidencePort, judge: SideBySideJudgePort) =>
      new PairJudgments(evidence, judge),
  },
  {
    provide: RUN_ACCEPTANCE,
    inject: [STATION_FACTS],
    useFactory: (facts: StationFactsPort) => new RunAcceptance(facts),
  },
  {
    provide: STATION_JUDGE_CALIBRATIONS,
    inject: [StationJudgeReports],
    useFactory: (reports: StationJudgeReports) =>
      new StationJudgeCalibrations(reports),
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
    provide: ProjectRunFacts,
    inject: [
      DrizzleRunRecordRepository,
      DrizzleTaskActionsRepository,
      DrizzlePullRequestRecordRepository,
      DrizzleRunFacts,
      TRANSACTION,
    ],
    useFactory: (
      records: DrizzleRunRecordRepository,
      taskActions: DrizzleTaskActionsRepository,
      pullRequests: DrizzlePullRequestRecordRepository,
      facts: DrizzleRunFacts,
      transaction: TransactionPort,
    ) =>
      new ProjectRunFacts(
        records,
        taskActions,
        pullRequests,
        facts,
        new RunEndings(),
        transaction,
      ),
  },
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
    inject: [ProjectRunFacts, CLOCK, LOGGER],
    useFactory: (
      facts: ProjectRunFacts,
      clock: ClockPort,
      logger: LoggerPort,
    ) => new CheckRunFacts(facts, clock, logger),
  },
  {
    provide: PendingJobWorker,
    inject: [
      WorkJudgings,
      WorkClaimsRevisions,
      WorkClaimsSources,
      EndOverdueClaimsRevisions,
      PurgeExpiredTombstones,
      CheckRunFacts,
      RecheckJudgeDisagreements,
      LOGGER,
    ],
    useFactory: (
      judgings: WorkJudgings,
      revisions: WorkClaimsRevisions,
      sources: WorkClaimsSources,
      overdue: EndOverdueClaimsRevisions,
      tombstones: PurgeExpiredTombstones,
      facts: CheckRunFacts,
      disagreements: RecheckJudgeDisagreements,
      logger: LoggerPort,
    ) =>
      new PendingJobWorker(
        [
          judgings,
          revisions,
          sources,
          overdue,
          tombstones,
          facts,
          disagreements,
        ],
        logger,
      ),
  },
  {
    provide: RecordJudgeScore,
    inject: [DrizzleScoreRepository, FactRecorder, TRANSACTION, ID_GENERATOR],
    useFactory: (
      scores: DrizzleScoreRepository,
      recorder: FactRecorder,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
    ) => new RecordJudgeScore(scores, recorder, transaction, ids),
  },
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
      DrizzleJudgingRepository,
      DrizzleScoreRepository,
      DrizzleTaskActionsRepository,
      DrizzleTaskFailuresRepository,
      DrizzleTaskChangeShapeRepository,
      DrizzlePullRequestRecordRepository,
      DrizzleStationAlertStateRepository,
      DrizzleChats,
      DrizzleJudgeDisagreementRepository,
      DrizzleClaimsRevisionRepository,
      DrizzleClaimsSourceRepository,
      DrizzleDeletions,
      TRANSACTION,
    ],
    useFactory: (
      records: DrizzleRunRecordRepository,
      judgings: DrizzleJudgingRepository,
      scores: DrizzleScoreRepository,
      taskActions: DrizzleTaskActionsRepository,
      failures: DrizzleTaskFailuresRepository,
      shapes: DrizzleTaskChangeShapeRepository,
      pullRequests: DrizzlePullRequestRecordRepository,
      alertStates: DrizzleStationAlertStateRepository,
      chats: DrizzleChats,
      disagreements: DrizzleJudgeDisagreementRepository,
      revisions: DrizzleClaimsRevisionRepository,
      sources: DrizzleClaimsSourceRepository,
      deletions: DrizzleDeletions,
      transaction: TransactionPort,
    ) =>
      new DeleteInsights(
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
          disagreements,
          revisions,
          sources,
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
      RequestJudging,
      RecordJudgeScore,
      RecordRunUsageSummary,
      RecordRunMemories,
      RecordStationPass,
      RecordTaskFailure,
      RecordTaskAction,
      RecordChat,
      RecordChatSpend,
      RecordPullRequests,
      RecordChangeShape,
      WatchStations,
      AlertInbox,
      WorkJudgings,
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
      judging: RequestJudging,
      scoring: RecordJudgeScore,
      recordingUsage: RecordRunUsageSummary,
      remembering: RecordRunMemories,
      passing: RecordStationPass,
      failing: RecordTaskFailure,
      recordingTaskActions: RecordTaskAction,
      chatting: RecordChat,
      spendingInChats: RecordChatSpend,
      recording: RecordPullRequests,
      shaping: RecordChangeShape,
      watching: WatchStations,
      alerting: AlertInbox,
      waking: WorkJudgings,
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
          judging,
          scoring,
          recordingUsage,
          remembering,
          passing,
          failing,
          recordingTaskActions,
          chatting,
          spendingInChats,
          recording,
          shaping,
          watching,
          alerting,
          waking,
        }),
      );
      return true;
    },
  },
];
