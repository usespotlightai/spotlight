import {
  CATALOG,
  type CatalogPort,
} from '@catalog/application/ports/catalog.port';
import {
  MEMBER_LOOKUP,
  type MemberLookupPort,
} from '@identity/application/ports/member-lookup.port';
import {
  TEAM_DEPENDENTS,
  type TeamDependentsPort,
} from '@identity/application/ports/team-dependents.port';
import {
  TEAM_DIRECTORY,
  type TeamDirectoryPort,
} from '@identity/application/ports/team-directory.port';
import { WORKSPACE_ACCESS } from '@identity/application/ports/workspace-access.port';
import { ChooseDefaultAgentCommand } from '@lines/application/commands/choose-default-agent.command';
import { CreateLineCommand } from '@lines/application/commands/create-line.command';
import { DeleteLineCommand } from '@lines/application/commands/delete-line.command';
import { ChooseDefaultAgentHandler } from '@lines/application/commands/handlers/choose-default-agent.handler';
import { CreateLineHandler } from '@lines/application/commands/handlers/create-line.handler';
import { DeleteLineHandler } from '@lines/application/commands/handlers/delete-line.handler';
import { UpdateLineHandler } from '@lines/application/commands/handlers/update-line.handler';
import { UpdateLineCommand } from '@lines/application/commands/update-line.command';
import { ClearDefaultAssignees } from '@lines/application/events/handlers/clear-default-assignees.handler';
import { DeleteTeamLines } from '@lines/application/events/handlers/delete-team-lines.handler';
import { SeedLines } from '@lines/application/events/handlers/seed-lines.handler';
import { linesEventMappers } from '@lines/application/integration-events/lines.event-mappers';
import { APPLIED_COMMITS } from '@lines/application/ports/applied-commits.port';
import {
  CANARY_TERMS,
  type CanaryTermsPort,
} from '@lines/application/ports/canary-terms.port';
import {
  type ContentHashPort,
  LINES_CONTENT_HASH,
} from '@lines/application/ports/content-hash.port';
import { ENABLED_AT_STATIONS } from '@lines/application/ports/enabled-at-stations.port';
import {
  KEPT_WORKING_COPY_STORES,
  type KeptWorkingCopyStoresPort,
} from '@lines/application/ports/kept-working-copy-stores.port';
import {
  LINE_COMPILER,
  type LineCompilerPort,
} from '@lines/application/ports/line-compiler.port';
import { LINE_IMAGES } from '@lines/application/ports/line-images.port';
import { LINE_READER } from '@lines/application/ports/line-reader.port';
import {
  LINE_RENDERING,
  type LineRenderingPort,
} from '@lines/application/ports/line-rendering.port';
import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import {
  PUBLISHED_LINE_VIEWS,
  type PublishedLineViewsPort,
} from '@lines/application/ports/published-line-views.port';
import {
  SEEDING_HARNESS,
  type SeedingHarnessPort,
} from '@lines/application/ports/seeding-harness.port';
import { SKILL_TOOLS } from '@lines/application/ports/skill-tools.port';
import {
  STATION_DELETION_GUARD,
  type StationDeletionGuardPort,
} from '@lines/application/ports/station-deletion-guard.port';
import {
  STATION_REFERENCE_LOCKS,
  type StationReferenceLocksPort,
} from '@lines/application/ports/station-reference-locks.port';
import { STATION_VARIANTS } from '@lines/application/ports/station-variants.port';
import { ImportLineHandler } from '@lines/application/queries/handlers/import-line.handler';
import { ListLineResourcesHandler } from '@lines/application/queries/handlers/list-line-resources.handler';
import { ListLinesHandler } from '@lines/application/queries/handlers/list-lines.handler';
import { ReadLineHandler } from '@lines/application/queries/handlers/read-line.handler';
import { ImportLineQuery } from '@lines/application/queries/import-line.query';
import { ListLineResourcesQuery } from '@lines/application/queries/list-line-resources.query';
import { ListLinesQuery } from '@lines/application/queries/list-lines.query';
import { ReadLineQuery } from '@lines/application/queries/read-line.query';
import { ApplyLines } from '@lines/application/services/apply-lines.service';
import { CatalogDenials } from '@lines/application/services/catalog-denials.service';
import { LineViews } from '@lines/application/services/line-views.service';
import { PublishedLines } from '@lines/application/services/published-lines.service';
import { StationVariants } from '@lines/application/services/station-variants.service';
import { LINES_PAYLOAD_TYPES } from '@lines/infrastructure/events/lines-payload-types';
import { LineDefinitionRendering } from '@lines/infrastructure/lines/line-definition-rendering';
import { LineCompiler } from '@lines/infrastructure/lines/line.compile';
import { DrizzleAppliedCommits } from '@lines/infrastructure/persistence/drizzle/readers/applied-commits.reader';
import { DrizzleEnabledAtStations } from '@lines/infrastructure/persistence/drizzle/readers/enabled-at-stations.reader';
import { DrizzleLineDependents } from '@lines/infrastructure/persistence/drizzle/readers/line-dependents.reader';
import { DrizzleLineImages } from '@lines/infrastructure/persistence/drizzle/readers/line-images.reader';
import { DrizzleLineResources } from '@lines/infrastructure/persistence/drizzle/readers/line-resources.reader';
import { DrizzleLineReader } from '@lines/infrastructure/persistence/drizzle/readers/line.reader';
import { DrizzlePublishedLineViews } from '@lines/infrastructure/persistence/drizzle/readers/published-line-views.reader';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import { DrizzleStationVariantRepository } from '@lines/infrastructure/persistence/drizzle/repositories/station-variant.repository';
import { DrizzleStationReferenceLocks } from '@lines/infrastructure/persistence/drizzle/station-reference-locks';
import { linesProjections } from '@lines/presentation/events/lines.projections';
import { linesSubscribers } from '@lines/presentation/events/lines.subscribers';
import { LineResourceController } from '@lines/presentation/http/controllers/line-resource.controller';
import { LineController } from '@lines/presentation/http/controllers/line.controller';
import type { Provider, Type } from '@nestjs/common';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import { IDEMPOTENT_CREATES } from '@shared-kernel/application/ports/idempotent-creates.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';

const LINES_DEPENDENTS = Symbol('LINES_DEPENDENTS');

const LINES_EVENTS = Symbol('LINES_EVENTS');

const LINES_PROJECTIONS = Symbol('LINES_PROJECTIONS');

export const LINES_CONTROLLERS: readonly Type[] = [
  LineController,
  LineResourceController,
];

export const LINES_PROVIDERS: readonly Provider[] = [
  DrizzleLineRepository,
  DrizzleAppliedCommits,
  { provide: APPLIED_COMMITS, useExisting: DrizzleAppliedCommits },
  {
    provide: LINES_PROJECTIONS,
    inject: [EventProjections, DrizzleAppliedCommits, CLOCK],
    useFactory: (
      projections: EventProjections,
      ledger: DrizzleAppliedCommits,
      clock: ClockPort,
    ) => {
      projections.register(linesProjections(ledger, clock));
      return true;
    },
  },
  DrizzleLineDependents,
  { provide: ENABLED_AT_STATIONS, useClass: DrizzleEnabledAtStations },
  {
    provide: STATION_REFERENCE_LOCKS,
    useClass: DrizzleStationReferenceLocks,
  },
  { provide: LINE_READER, useClass: DrizzleLineReader },
  { provide: LINE_IMAGES, useClass: DrizzleLineImages },
  {
    provide: LINE_COMPILER,
    inject: [CANARY_TERMS],
    useFactory: (terms: CanaryTermsPort) => new LineCompiler(terms),
  },
  { provide: LINE_RENDERING, useClass: LineDefinitionRendering },
  { provide: LINE_RESOURCES, useClass: DrizzleLineResources },
  { provide: PUBLISHED_LINE_VIEWS, useClass: DrizzlePublishedLineViews },

  {
    provide: LINES_DEPENDENTS,
    inject: [TEAM_DEPENDENTS, DrizzleLineDependents],
    useFactory: (
      dependents: TeamDependentsPort,
      lines: DrizzleLineDependents,
    ) => {
      dependents.register(lines);
      return true;
    },
  },

  {
    provide: CatalogDenials,
    inject: [CATALOG],
    useFactory: (catalog: CatalogPort) => new CatalogDenials(catalog),
  },

  {
    provide: ApplyLines,
    inject: [
      DrizzleLineRepository,
      STATION_DELETION_GUARD,
      STATION_REFERENCE_LOCKS,
      ID_GENERATOR,
    ],
    useFactory: (
      lines: DrizzleLineRepository,
      guard: StationDeletionGuardPort,
      references: StationReferenceLocksPort,
      ids: IdGeneratorPort,
    ) => new ApplyLines(lines, guard, references, ids),
  },

  {
    provide: LineViews,
    inject: [TEAM_DIRECTORY, KEPT_WORKING_COPY_STORES, DrizzleLineRepository],
    useFactory: (
      teams: TeamDirectoryPort,
      stores: KeptWorkingCopyStoresPort,
      lines: DrizzleLineRepository,
    ) => new LineViews(teams, stores, lines),
  },

  {
    provide: LINES,
    inject: [
      DrizzleLineRepository,
      PUBLISHED_LINE_VIEWS,
      LINE_RESOURCES,
      LINE_COMPILER,
      LINE_RENDERING,
      CatalogDenials,
      ID_GENERATOR,
      LINES_CONTENT_HASH,
    ],
    useFactory: (
      lines: DrizzleLineRepository,
      views: PublishedLineViewsPort,
      resources: LineResourcesPort,
      compiler: LineCompilerPort,
      rendering: LineRenderingPort,
      catalog: CatalogDenials,
      ids: IdGeneratorPort,
      hash: ContentHashPort,
    ) =>
      new PublishedLines(
        lines,
        views,
        resources,
        compiler,
        rendering,
        catalog,
        ids,
        hash,
      ),
  },
  { provide: LINES_CONTENT_HASH, useClass: Sha256ContentHash },
  DrizzleStationVariantRepository,
  {
    provide: STATION_VARIANTS,
    inject: [DrizzleStationVariantRepository, LINES, CLOCK, CANARY_TERMS],
    useFactory: (
      variants: DrizzleStationVariantRepository,
      lines: LinesPort,
      clock: ClockPort,
      terms: CanaryTermsPort,
    ) => new StationVariants(variants, lines, clock, terms),
  },

  {
    provide: LINES_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      EventSubscribers,
      DrizzleLineRepository,
      ApplyLines,
      TRANSACTION,
      ID_GENERATOR,
      LOGGER,
      SEEDING_HARNESS,
      LINES_CONTENT_HASH,
      MEMBER_LOOKUP,
      DrizzleAppliedCommits,
      TEAM_DIRECTORY,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      subscribers: EventSubscribers,
      lines: DrizzleLineRepository,
      applying: ApplyLines,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      logger: LoggerPort,
      seedingHarness: SeedingHarnessPort,
      hash: ContentHashPort,
      directory: MemberLookupPort,
      ledger: DrizzleAppliedCommits,
      teams: TeamDirectoryPort,
    ) => {
      types.register('lines', LINES_PAYLOAD_TYPES);
      mappers.register(linesEventMappers(hash));
      subscribers.register(
        linesSubscribers({
          seeding: new SeedLines(
            lines,
            teams,
            ids,
            seedingHarness.harness,
            logger,
          ),
          deleting: new DeleteTeamLines(lines, applying, transaction, logger),
          clearing: new ClearDefaultAssignees(lines, directory, logger),
          ledger,
        }),
      );
      return true;
    },
  },

  ...bindQueryHandler(ListLinesQuery, ListLinesHandler, [
    WORKSPACE_ACCESS,
    LINE_READER,
    SKILL_TOOLS,
  ]),

  ...bindCommandHandler(CreateLineCommand, CreateLineHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    LINE_COMPILER,
    ApplyLines,
    IDEMPOTENT_CREATES,
    TRANSACTION,
    CatalogDenials,
  ]),

  ...bindCommandHandler(ChooseDefaultAgentCommand, ChooseDefaultAgentHandler, [
    WORKSPACE_ACCESS,
    DrizzleLineRepository,
  ]),

  ...bindCommandHandler(UpdateLineCommand, UpdateLineHandler, [
    WORKSPACE_ACCESS,
    LINE_COMPILER,
    DrizzleLineRepository,
    ApplyLines,
    TRANSACTION,
    CatalogDenials,
  ]),

  ...bindCommandHandler(DeleteLineCommand, DeleteLineHandler, [
    WORKSPACE_ACCESS,
    DrizzleLineRepository,
    ApplyLines,
    TRANSACTION,
  ]),

  ...bindQueryHandler(ReadLineQuery, ReadLineHandler, [
    WORKSPACE_ACCESS,
    LINE_RESOURCES,
    LineViews,
  ]),

  ...bindQueryHandler(ImportLineQuery, ImportLineHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    LINE_RESOURCES,
    LineViews,
  ]),

  ...bindQueryHandler(ListLineResourcesQuery, ListLineResourcesHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    LINE_RESOURCES,
    LineViews,
    KEPT_WORKING_COPY_STORES,
  ]),
];
