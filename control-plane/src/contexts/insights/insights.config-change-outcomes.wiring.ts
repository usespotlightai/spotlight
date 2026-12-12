import {
  PULL_REQUEST_COMMENTS,
  type PullRequestCommentsPort,
} from '@github/application/ports/pull-request-comments.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import {
  WORKSPACE_CONNECTIONS,
  type WorkspaceConnectionsPort,
} from '@github/application/ports/workspace-connections.port';
import {
  COMMIT_CONFIG_PULL_REQUESTS,
  type CommitConfigPullRequestsPort,
} from '@insights/application/ports/commit-config-pull-requests.port';
import {
  CONFIG_CHANGE_COMMENTS,
  type ConfigChangeCommentsPort,
} from '@insights/application/ports/config-change-comments.port';
import {
  CONFIG_CHANGE_COMMITS,
  type ConfigChangeCommitsPort,
} from '@insights/application/ports/config-change-commits.port';
import {
  CONFIG_CHANGE_NOTICES,
  type ConfigChangeNoticesPort,
} from '@insights/application/ports/config-change-notices.port';
import {
  CONFIG_CHANGE_OUTCOME_LOCKS,
  type ConfigChangeOutcomeLocksPort,
} from '@insights/application/ports/config-change-outcome-locks.port';
import {
  CONFIG_CHANGE_RUNS,
  type ConfigChangeRunsPort,
} from '@insights/application/ports/config-change-runs.port';
import { CONFIG_CHANGE_VERDICTS } from '@insights/application/ports/config-change-verdicts.port';
import {
  FOLLOW_UPS,
  type FollowUpsPort,
} from '@insights/application/ports/follow-ups.port';
import {
  STATION_CONFIG_PULL_REQUESTS,
  type StationConfigPullRequestsPort,
} from '@insights/application/ports/station-config-pull-requests.port';
import {
  STATION_FACTS,
  type StationFactsPort,
} from '@insights/application/ports/station-facts.port';
import {
  STATION_NAMES,
  type StationNamesPort,
} from '@insights/application/ports/station-names.port';
import { ReadConfigChangeOutcomesHandler } from '@insights/application/queries/handlers/read-config-change-outcomes.handler';
import { ReadConfigChangeOutcomesQuery } from '@insights/application/queries/read-config-change-outcomes.query';
import { AdviseWorseConfigChanges } from '@insights/application/services/advise-worse-config-changes.service';
import { CommentConfigChangeOutcomes } from '@insights/application/services/comment-config-change-outcomes.service';
import { ConfigChangeOutcomes } from '@insights/application/services/config-change-outcomes.service';
import { ConfigChangeVerdicts } from '@insights/application/services/config-change-verdicts.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { LinkConfigChangePullRequests } from '@insights/application/services/link-config-change-pull-requests.service';
import { RemeasureConfigChangeOutcomes } from '@insights/application/services/remeasure-config-change-outcomes.service';
import { TeamScopes } from '@insights/application/services/team-scopes.service';
import { GitHubCommitConfigPullRequests } from '@insights/infrastructure/acl/github-commit-config-pull-requests.adapter';
import { GitHubConfigChangeComments } from '@insights/infrastructure/acl/github-config-change-comments.adapter';
import { LinesConfigChangeCommits } from '@insights/infrastructure/acl/lines-config-change-commits.adapter';
import { LinesStationNames } from '@insights/infrastructure/acl/lines-station-names.adapter';
import { WorkConfigChangeNotices } from '@insights/infrastructure/acl/work-config-change-notices.adapter';
import { WorkFollowUps } from '@insights/infrastructure/acl/work-follow-ups.adapter';
import { CONFIG_CHANGE_OUTCOME_PAYLOAD_TYPES } from '@insights/infrastructure/events/config-change-outcome-payload-types';
import { DrizzleConfigChangeOutcomeLocks } from '@insights/infrastructure/persistence/drizzle/config-change-outcome-locks';
import { DrizzleConfigChangeRuns } from '@insights/infrastructure/persistence/drizzle/readers/config-change-runs.reader';
import { DrizzleConfigChangeOutcomeCommentRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome-comment.repository';
import { DrizzleConfigChangeOutcomeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome.repository';
import { configChangeOutcomeSubscribers } from '@insights/presentation/events/config-change-outcomes.subscribers';
import { ConfigChangeOutcomesController } from '@insights/presentation/http/controllers/config-change-outcomes.controller';
import {
  APPLIED_COMMITS,
  type AppliedCommitsPort,
} from '@lines/application/ports/applied-commits.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import type { Provider, Type } from '@nestjs/common';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { PayloadTypes } from '@platform/events/payload-types';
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
  NOTICES,
  type NoticesPort,
} from '@work/application/ports/notices.port';
import {
  TASK_MESSAGES,
  type TaskMessagesPort,
} from '@work/application/ports/task-messages.port';

const CONFIG_CHANGE_OUTCOME_EVENTS = Symbol(
  'INSIGHTS_CONFIG_CHANGE_OUTCOME_EVENTS',
);

export const CONFIG_CHANGE_OUTCOME_CONTROLLERS: readonly Type[] = [
  ConfigChangeOutcomesController,
];

export const CONFIG_CHANGE_OUTCOME_PROVIDERS: readonly Provider[] = [
  DrizzleConfigChangeOutcomeRepository,
  {
    provide: CONFIG_CHANGE_VERDICTS,
    inject: [DrizzleConfigChangeOutcomeRepository],
    useFactory: (outcomes: DrizzleConfigChangeOutcomeRepository) =>
      new ConfigChangeVerdicts(outcomes),
  },
  { provide: CONFIG_CHANGE_RUNS, useClass: DrizzleConfigChangeRuns },
  {
    provide: CONFIG_CHANGE_OUTCOME_LOCKS,
    useClass: DrizzleConfigChangeOutcomeLocks,
  },
  {
    provide: FOLLOW_UPS,
    inject: [TASK_MESSAGES],
    useFactory: (messages: TaskMessagesPort) => new WorkFollowUps(messages),
  },
  {
    provide: CONFIG_CHANGE_COMMENTS,
    inject: [WORKSPACE_CONNECTIONS, PULL_REQUEST_COMMENTS],
    useFactory: (
      connections: WorkspaceConnectionsPort,
      comments: PullRequestCommentsPort,
    ) => new GitHubConfigChangeComments(connections, comments),
  },
  {
    provide: CONFIG_CHANGE_NOTICES,
    inject: [NOTICES],
    useFactory: (notices: NoticesPort) => new WorkConfigChangeNotices(notices),
  },
  {
    provide: STATION_NAMES,
    inject: [LINES],
    useFactory: (lines: LinesPort) => new LinesStationNames(lines),
  },
  {
    provide: CONFIG_CHANGE_COMMITS,
    inject: [APPLIED_COMMITS],
    useFactory: (applied: AppliedCommitsPort) =>
      new LinesConfigChangeCommits(applied),
  },
  {
    provide: COMMIT_CONFIG_PULL_REQUESTS,
    inject: [PULL_REQUESTS],
    useFactory: (pullRequests: PullRequestPort) =>
      new GitHubCommitConfigPullRequests(pullRequests),
  },
  {
    provide: LinkConfigChangePullRequests,
    inject: [
      DrizzleConfigChangeOutcomeRepository,
      COMMIT_CONFIG_PULL_REQUESTS,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      outcomes: DrizzleConfigChangeOutcomeRepository,
      pullRequests: CommitConfigPullRequestsPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new LinkConfigChangePullRequests(
        outcomes,
        pullRequests,
        clock,
        transaction,
        logger,
        reports,
        telemetry,
      ),
  },
  {
    provide: ConfigChangeOutcomes,
    inject: [
      DrizzleConfigChangeOutcomeRepository,
      STATION_FACTS,
      CONFIG_CHANGE_RUNS,
      FOLLOW_UPS,
      STATION_CONFIG_PULL_REQUESTS,
      CONFIG_CHANGE_COMMITS,
      FactRecorder,
      CONFIG_CHANGE_OUTCOME_LOCKS,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      outcomes: DrizzleConfigChangeOutcomeRepository,
      facts: StationFactsPort,
      runs: ConfigChangeRunsPort,
      followUps: FollowUpsPort,
      pullRequests: StationConfigPullRequestsPort,
      commits: ConfigChangeCommitsPort,
      recorder: FactRecorder,
      locks: ConfigChangeOutcomeLocksPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) =>
      new ConfigChangeOutcomes(
        { outcomes, facts, runs, followUps, pullRequests, commits },
        recorder,
        locks,
        ids,
        clock,
      ),
  },
  DrizzleConfigChangeOutcomeCommentRepository,
  {
    provide: CommentConfigChangeOutcomes,
    inject: [
      DrizzleConfigChangeOutcomeRepository,
      DrizzleConfigChangeOutcomeCommentRepository,
      STATION_NAMES,
      CONFIG_CHANGE_COMMENTS,
      CONFIG_CHANGE_OUTCOME_LOCKS,
      CLOCK,
      ERROR_REPORTS,
      LOGGER,
    ],
    useFactory: (
      outcomes: DrizzleConfigChangeOutcomeRepository,
      requests: DrizzleConfigChangeOutcomeCommentRepository,
      stations: StationNamesPort,
      comments: ConfigChangeCommentsPort,
      locks: ConfigChangeOutcomeLocksPort,
      clock: ClockPort,
      reports: ErrorReportsPort,
      logger: LoggerPort,
    ) =>
      new CommentConfigChangeOutcomes(
        { outcomes, requests, stations },
        comments,
        locks,
        clock,
        reports,
        logger,
      ),
  },
  {
    provide: RemeasureConfigChangeOutcomes,
    inject: [
      DrizzleConfigChangeOutcomeRepository,
      ConfigChangeOutcomes,
      CLOCK,
      ERROR_REPORTS,
      LOGGER,
    ],
    useFactory: (
      outcomes: DrizzleConfigChangeOutcomeRepository,
      measuring: ConfigChangeOutcomes,
      clock: ClockPort,
      reports: ErrorReportsPort,
      logger: LoggerPort,
    ) =>
      new RemeasureConfigChangeOutcomes(
        outcomes,
        measuring,
        clock,
        reports,
        logger,
      ),
  },
  {
    provide: AdviseWorseConfigChanges,
    inject: [
      DrizzleConfigChangeOutcomeRepository,
      STATION_NAMES,
      CONFIG_CHANGE_NOTICES,
      CONFIG_CHANGE_OUTCOME_LOCKS,
    ],
    useFactory: (
      outcomes: DrizzleConfigChangeOutcomeRepository,
      stations: StationNamesPort,
      notices: ConfigChangeNoticesPort,
      locks: ConfigChangeOutcomeLocksPort,
    ) => new AdviseWorseConfigChanges(outcomes, stations, notices, locks),
  },
  ...bindQueryHandler(
    ReadConfigChangeOutcomesQuery,
    ReadConfigChangeOutcomesHandler,
    [TeamScopes, DrizzleConfigChangeOutcomeRepository],
  ),
  {
    provide: CONFIG_CHANGE_OUTCOME_EVENTS,
    inject: [
      PayloadTypes,
      EventSubscribers,
      ConfigChangeOutcomes,
      CommentConfigChangeOutcomes,
      AdviseWorseConfigChanges,
    ],
    useFactory: (
      types: PayloadTypes,
      subscribers: EventSubscribers,
      measuring: ConfigChangeOutcomes,
      commenting: CommentConfigChangeOutcomes,
      advising: AdviseWorseConfigChanges,
    ) => {
      types.register('insights', CONFIG_CHANGE_OUTCOME_PAYLOAD_TYPES);
      subscribers.register(
        configChangeOutcomeSubscribers({ measuring, commenting, advising }),
      );
      return true;
    },
  },
];
