import {
  SETTLED_RUNS,
  type SettledRunsPort,
} from '@insights/application/ports/settled-runs.port';
import { CANARY_TERMS } from '@lines/application/ports/canary-terms.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import {
  STATION_VARIANTS,
  type StationVariantsPort,
} from '@lines/application/ports/station-variants.port';
import type { Provider, Type } from '@nestjs/common';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { StartCanaryHandler } from '@replays/application/commands/handlers/start-canary.handler';
import { StopCanaryHandler } from '@replays/application/commands/handlers/stop-canary.handler';
import { StartCanaryCommand } from '@replays/application/commands/start-canary.command';
import { StopCanaryCommand } from '@replays/application/commands/stop-canary.command';
import {
  CANARY_NOTICES,
  type CanaryNoticesPort,
} from '@replays/application/ports/canary-notices.port';
import {
  CANARY_PATTERNS,
  type CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import {
  CANARY_RUNS,
  type CanaryRunsPort,
} from '@replays/application/ports/canary-runs.port';
import {
  CANARY_STATIONS,
  type CanaryStationsPort,
} from '@replays/application/ports/canary-stations.port';
import {
  CONFIG_REPOSITORY,
  type ConfigRepositoryPort,
} from '@replays/application/ports/config-repository.port';
import {
  JUDGES,
  type JudgesPort,
} from '@replays/application/ports/judges.port';
import {
  LINES as REPLAYS_LINES,
  type LinesPort as ReplaysLinesPort,
} from '@replays/application/ports/lines.port';
import {
  RUN_SETTLEMENTS,
  type RunSettlementsPort,
} from '@replays/application/ports/run-settlements.port';
import { ListCanariesHandler } from '@replays/application/queries/handlers/list-canaries.handler';
import { ReadCanaryHandler } from '@replays/application/queries/handlers/read-canary.handler';
import { ListCanariesQuery } from '@replays/application/queries/list-canaries.query';
import { ReadCanaryQuery } from '@replays/application/queries/read-canary.query';
import { CanaryBaselines } from '@replays/application/services/canary-baselines.service';
import { ConcludeCanaries } from '@replays/application/services/conclude-canaries.service';
import { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { SearchMonths } from '@replays/application/services/search-months.service';
import { SearchSchedules } from '@replays/application/services/search-schedules.service';
import { StartCanary } from '@replays/application/services/start-canary.service';
import { StartProposedCanaries } from '@replays/application/services/start-proposed-canaries.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { CanaryNotices } from '@replays/infrastructure/acl/canary-notices.adapter';
import { WorkCanaryRuns } from '@replays/infrastructure/acl/canary-runs.adapter';
import { LinesCanaryStations } from '@replays/infrastructure/acl/canary-stations.adapter';
import { ReplaysCanaryTerms } from '@replays/infrastructure/acl/canary-terms.adapter';
import { InsightsRunSettlements } from '@replays/infrastructure/acl/run-settlements.adapter';
import { DrizzleCanaryRepository } from '@replays/infrastructure/persistence/drizzle/repositories/canary.repository';
import { DrizzleCandidateRepository } from '@replays/infrastructure/persistence/drizzle/repositories/candidate.repository';
import { DrizzleConfigPullRequestRepository } from '@replays/infrastructure/persistence/drizzle/repositories/config-pull-request.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import { canarySubscribers } from '@replays/presentation/events/canary.subscribers';
import { CanariesController } from '@replays/presentation/http/controllers/canaries.controller';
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
  NOTICES,
  type NoticesPort,
} from '@work/application/ports/notices.port';
import {
  VARIANT_RUNS,
  type VariantRunsPort,
} from '@work/application/ports/variant-runs.port';

const CANARY_EVENTS = Symbol('REPLAYS_CANARY_EVENTS');

export const CANARY_CONTROLLERS: readonly Type[] = [CanariesController];

export const CANARY_PROVIDERS: readonly Provider[] = [
  DrizzleCanaryRepository,
  { provide: CANARY_TERMS, useClass: ReplaysCanaryTerms },
  {
    provide: CANARY_STATIONS,
    inject: [LINES, STATION_VARIANTS],
    useFactory: (lines: LinesPort, variants: StationVariantsPort) =>
      new LinesCanaryStations(lines, variants),
  },
  {
    provide: CANARY_RUNS,
    inject: [VARIANT_RUNS],
    useFactory: (runs: VariantRunsPort) => new WorkCanaryRuns(runs),
  },
  {
    provide: RUN_SETTLEMENTS,
    inject: [SETTLED_RUNS],
    useFactory: (settled: SettledRunsPort) =>
      new InsightsRunSettlements(settled),
  },
  {
    provide: CANARY_NOTICES,
    inject: [NOTICES],
    useFactory: (notices: NoticesPort) => new CanaryNotices(notices),
  },
  {
    provide: CanaryBaselines,
    inject: [
      CANARY_RUNS,
      RUN_SETTLEMENTS,
      DrizzleSearchRepository,
      CANARY_PATTERNS,
      CLOCK,
    ],
    useFactory: (
      runs: CanaryRunsPort,
      settlements: RunSettlementsPort,
      searches: DrizzleSearchRepository,
      patterns: CanaryPatternsPort,
      clock: ClockPort,
    ) => new CanaryBaselines(runs, settlements, searches, patterns, clock),
  },
  {
    provide: StartCanary,
    inject: [
      DrizzleCanaryRepository,
      DrizzleConfigPullRequestRepository,
      DrizzleCandidateRepository,
      DrizzleSearchRepository,
      StationConfigs,
      REPLAYS_LINES,
      CANARY_STATIONS,
      CanaryBaselines,
      SearchMonths,
      ID_GENERATOR,
      CLOCK,
      LOGGER,
      JUDGES,
      TRANSACTION,
    ],
    useFactory: (
      canaries: DrizzleCanaryRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      candidates: DrizzleCandidateRepository,
      searches: DrizzleSearchRepository,
      configs: StationConfigs,
      lines: ReplaysLinesPort,
      stations: CanaryStationsPort,
      baselines: CanaryBaselines,
      months: SearchMonths,
      ids: IdGeneratorPort,
      clock: ClockPort,
      logger: LoggerPort,
      judges: JudgesPort,
      transaction: TransactionPort,
    ) =>
      new StartCanary(
        canaries,
        pullRequests,
        candidates,
        searches,
        configs,
        lines,
        stations,
        baselines,
        months,
        ids,
        clock,
        logger,
        judges,
        transaction,
      ),
  },
  {
    provide: ReadCanaries,
    inject: [
      DrizzleCanaryRepository,
      DrizzleConfigPullRequestRepository,
      CANARY_STATIONS,
      StationConfigs,
      CANARY_RUNS,
      RUN_SETTLEMENTS,
      DrizzleSearchRepository,
      CANARY_PATTERNS,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      canaries: DrizzleCanaryRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      stations: CanaryStationsPort,
      configs: StationConfigs,
      runs: CanaryRunsPort,
      settlements: RunSettlementsPort,
      searches: DrizzleSearchRepository,
      patterns: CanaryPatternsPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new ReadCanaries(
        canaries,
        pullRequests,
        stations,
        configs,
        runs,
        settlements,
        searches,
        patterns,
        clock,
        logger,
      ),
  },
  {
    provide: StartProposedCanaries,
    inject: [
      DrizzleConfigPullRequestRepository,
      StartCanary,
      CONFIG_REPOSITORY,
      StationConfigs,
      LOGGER,
    ],
    useFactory: (
      pullRequests: DrizzleConfigPullRequestRepository,
      starting: StartCanary,
      configs: ConfigRepositoryPort,
      stations: StationConfigs,
      logger: LoggerPort,
    ) =>
      new StartProposedCanaries(
        pullRequests,
        starting,
        configs,
        stations,
        logger,
      ),
  },
  {
    provide: ConcludeCanaries,
    inject: [
      DrizzleCanaryRepository,
      DrizzleConfigPullRequestRepository,
      CANARY_STATIONS,
      CONFIG_REPOSITORY,
      CANARY_NOTICES,
      StartCanary,
      FollowConfigPullRequests,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      canaries: DrizzleCanaryRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      stations: CanaryStationsPort,
      configs: ConfigRepositoryPort,
      notices: CanaryNoticesPort,
      starting: StartCanary,
      following: FollowConfigPullRequests,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new ConcludeCanaries(
        canaries,
        pullRequests,
        stations,
        configs,
        notices,
        starting,
        following,
        transaction,
        clock,
        logger,
      ),
  },
  {
    provide: CANARY_EVENTS,
    inject: [
      EventSubscribers,
      ConcludeCanaries,
      SearchSchedules,
      StartProposedCanaries,
      ReadCanaries,
    ],
    useFactory: (
      subscribers: EventSubscribers,
      concluding: ConcludeCanaries,
      schedules: SearchSchedules,
      proposed: StartProposedCanaries,
      reading: ReadCanaries,
    ) => {
      subscribers.register(
        canarySubscribers(concluding, schedules, proposed, reading),
      );
      return true;
    },
  },
  ...bindCommandHandler(StartCanaryCommand, StartCanaryHandler, [
    ReplaysAccess,
    DrizzleConfigPullRequestRepository,
    StartCanary,
  ]),
  ...bindCommandHandler(StopCanaryCommand, StopCanaryHandler, [
    ReplaysAccess,
    DrizzleCanaryRepository,
    CLOCK,
  ]),
  ...bindQueryHandler(ListCanariesQuery, ListCanariesHandler, [
    ReplaysAccess,
    DrizzleCanaryRepository,
    DrizzleConfigPullRequestRepository,
  ]),
  ...bindQueryHandler(ReadCanaryQuery, ReadCanaryHandler, [
    ReplaysAccess,
    DrizzleCanaryRepository,
    DrizzleConfigPullRequestRepository,
  ]),
];
