import { EXPORTABLE_MEMORY_SETS } from '@configuration/application/ports/exportable-memory-sets.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import {
  REPOSITORY_CONTENTS,
  type RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import {
  PERSON_READER,
  type PersonReaderPort,
} from '@identity/application/ports/person-reader.port';
import {
  TEAM_DIRECTORY,
  type TeamDirectoryPort,
} from '@identity/application/ports/team-directory.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import {
  WORKSPACE_DIRECTORY,
  type WorkspaceDirectoryPort,
} from '@identity/application/ports/workspace-directory.port';
import {
  LINES as LINES_VIEW,
  type LinesPort as LinesViewPort,
} from '@lines/application/ports/lines.port';
import { AcceptMemoryCommand } from '@memory/application/commands/accept-memory.command';
import { CreateMemorySetCommand } from '@memory/application/commands/create-memory-set.command';
import { DeleteMemorySetCommand } from '@memory/application/commands/delete-memory-set.command';
import { ForgetCommand } from '@memory/application/commands/forget.command';
import { AcceptMemoryHandler } from '@memory/application/commands/handlers/accept-memory.handler';
import { CreateMemorySetHandler } from '@memory/application/commands/handlers/create-memory-set.handler';
import { DeleteMemorySetHandler } from '@memory/application/commands/handlers/delete-memory-set.handler';
import { ForgetHandler } from '@memory/application/commands/handlers/forget.handler';
import { LearnHandler } from '@memory/application/commands/handlers/learn.handler';
import { RecordDeliveryHandler } from '@memory/application/commands/handlers/record-delivery.handler';
import { RecordRecallHandler } from '@memory/application/commands/handlers/record-recall.handler';
import { RejectMemoryHandler } from '@memory/application/commands/handlers/reject-memory.handler';
import { RememberHandler } from '@memory/application/commands/handlers/remember.handler';
import { UpdateMemorySetHandler } from '@memory/application/commands/handlers/update-memory-set.handler';
import { LearnCommand } from '@memory/application/commands/learn.command';
import { RecordDeliveryCommand } from '@memory/application/commands/record-delivery.command';
import { RecordRecallCommand } from '@memory/application/commands/record-recall.command';
import { RejectMemoryCommand } from '@memory/application/commands/reject-memory.command';
import { RememberCommand } from '@memory/application/commands/remember.command';
import { UpdateMemorySetCommand } from '@memory/application/commands/update-memory-set.command';
import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import { MEMORY_EVENT_MAPPERS } from '@memory/application/integration-events/memory.event-mappers';
import { LINES, type LinesPort } from '@memory/application/ports/lines.port';
import {
  MEMORY_FOLDERS,
  type MemoryFoldersPort,
} from '@memory/application/ports/memory-folders.port';
import {
  MEMORY_PULL_REQUESTS,
  type MemoryPullRequestsPort,
} from '@memory/application/ports/memory-pull-requests.port';
import {
  MEMORY_RELEVANCE,
  type MemoryRelevancePort,
} from '@memory/application/ports/memory-relevance.port';
import {
  MEMORY_SET_COMPILER,
  type MemorySetCompilerPort,
} from '@memory/application/ports/memory-set-compiler.port';
import {
  MEMORY_USES,
  type MemoryUsesPort,
} from '@memory/application/ports/memory-uses.port';
import { PEOPLE, type PeoplePort } from '@memory/application/ports/people.port';
import { PROPOSED_MEMORIES } from '@memory/application/ports/proposed-memories.port';
import { RETIREMENT_PROPOSALS } from '@memory/application/ports/retirement-proposals.port';
import {
  REVIEWS,
  type ReviewsPort,
} from '@memory/application/ports/reviews.port';
import {
  RUN_LINKS,
  type RunLinksPort,
} from '@memory/application/ports/run-links.port';
import {
  STANDING_MEMORIES,
  type StandingMemoriesPort,
} from '@memory/application/ports/standing-memories.port';
import { TEAM_MEMORY_USE } from '@memory/application/ports/team-memory-use.port';
import { WORK, type WorkPort } from '@memory/application/ports/work.port';
import { CheckMemorySetQuery } from '@memory/application/queries/check-memory-set.query';
import { CheckMemorySetHandler } from '@memory/application/queries/handlers/check-memory-set.handler';
import { ImportMemorySetHandler } from '@memory/application/queries/handlers/import-memory-set.handler';
import { ListMemorySetsHandler } from '@memory/application/queries/handlers/list-memory-sets.handler';
import { ListTeamMemoriesHandler } from '@memory/application/queries/handlers/list-team-memories.handler';
import { ListTeamMemorySetsHandler } from '@memory/application/queries/handlers/list-team-memory-sets.handler';
import { ReadMemoryFilesHandler } from '@memory/application/queries/handlers/read-memory-files.handler';
import { ReadMemoryReviewHandler } from '@memory/application/queries/handlers/read-memory-review.handler';
import { ReadMemorySetHandler } from '@memory/application/queries/handlers/read-memory-set.handler';
import { ReadProposedMemoryHandler } from '@memory/application/queries/handlers/read-proposed-memory.handler';
import { ReadRunMemoriesHandler } from '@memory/application/queries/handlers/read-run-memories.handler';
import { RecallMemoriesHandler } from '@memory/application/queries/handlers/recall-memories.handler';
import { RecallMemoryHandler } from '@memory/application/queries/handlers/recall-memory.handler';
import { ImportMemorySetQuery } from '@memory/application/queries/import-memory-set.query';
import { ListMemorySetsQuery } from '@memory/application/queries/list-memory-sets.query';
import { ListTeamMemoriesQuery } from '@memory/application/queries/list-team-memories.query';
import { ListTeamMemorySetsQuery } from '@memory/application/queries/list-team-memory-sets.query';
import { ReadMemoryFilesQuery } from '@memory/application/queries/read-memory-files.query';
import { ReadMemoryReviewQuery } from '@memory/application/queries/read-memory-review.query';
import { ReadMemorySetQuery } from '@memory/application/queries/read-memory-set.query';
import { ReadProposedMemoryQuery } from '@memory/application/queries/read-proposed-memory.query';
import { ReadRunMemoriesQuery } from '@memory/application/queries/read-run-memories.query';
import { RecallMemoriesQuery } from '@memory/application/queries/recall-memories.query';
import { RecallMemoryQuery } from '@memory/application/queries/recall-memory.query';
import { AlikeMemories } from '@memory/application/services/alike-memories.service';
import { ApplicableMemories } from '@memory/application/services/applicable-memories.service';
import { CheckMemoryPullRequests } from '@memory/application/services/check-memory-pull-requests.service';
import { DeleteMemoryProposalSet } from '@memory/application/services/delete-memory-proposal-set.service';
import { DeleteTeamMemories } from '@memory/application/services/delete-team-memories.service';
import { DraftMemoryPullRequests } from '@memory/application/services/draft-memory-pull-requests.service';
import { DraftMemoryRetirements } from '@memory/application/services/draft-memory-retirements.service';
import { ExportableMemorySets } from '@memory/application/services/exportable-memory-sets.service';
import { MemoriesForBriefing } from '@memory/application/services/memories-for-briefing.service';
import { MemoryAccess } from '@memory/application/services/memory-access.service';
import { MemoryDrafts } from '@memory/application/services/memory-drafts.service';
import { MemoryReviews } from '@memory/application/services/memory-reviews.service';
import { MemorySetResources } from '@memory/application/services/memory-set-resources.service';
import { MemoryViews } from '@memory/application/services/memory-views.service';
import { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import { ProposedMemories } from '@memory/application/services/proposed-memories.service';
import { RecordMemoryUses } from '@memory/application/services/record-memory-uses.service';
import { RecordRunMemoryUses } from '@memory/application/services/record-run-memory-uses.service';
import { RetirementProposals } from '@memory/application/services/retirement-proposals.service';
import { RunProposing } from '@memory/application/services/run-proposing.service';
import { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import { StationMemories } from '@memory/application/services/station-memories.service';
import {
  MEMORY_PROPOSAL_SETS,
  type MemoryProposalSetRepository,
} from '@memory/domain/repositories/memory-proposal-set.repository';
import {
  MEMORY_RETIREMENTS,
  type MemoryRetirementRepository,
} from '@memory/domain/repositories/memory-retirement.repository';
import {
  MEMORY_SETS,
  type MemorySetRepository,
} from '@memory/domain/repositories/memory-set.repository';
import { Lines } from '@memory/infrastructure/acl/lines.adapter';
import { MemoryFolders } from '@memory/infrastructure/acl/memory-folders.adapter';
import { MemoryPullRequests } from '@memory/infrastructure/acl/memory-pull-requests.adapter';
import { People } from '@memory/infrastructure/acl/people.adapter';
import { Reviews } from '@memory/infrastructure/acl/reviews.adapter';
import { Work } from '@memory/infrastructure/acl/work.adapter';
import { MemorySetCompiler } from '@memory/infrastructure/compilers/memory-set.compile';
import { MEMORY_PAYLOAD_TYPES } from '@memory/infrastructure/events/memory-payload-types';
import { WebRunLinks } from '@memory/infrastructure/links/web-run-links';
import { DrizzleMemoryProposalSetRepository } from '@memory/infrastructure/persistence/drizzle/repositories/memory-proposal-set.repository';
import { DrizzleMemoryRelevance } from '@memory/infrastructure/persistence/drizzle/repositories/memory-relevance.reader';
import { DrizzleMemoryRetirements } from '@memory/infrastructure/persistence/drizzle/repositories/memory-retirement.repository';
import { DrizzleMemorySets } from '@memory/infrastructure/persistence/drizzle/repositories/memory-set.repository';
import { DrizzleMemoryUses } from '@memory/infrastructure/persistence/drizzle/repositories/memory-uses.ledger';
import { DrizzleStandingMemories } from '@memory/infrastructure/persistence/drizzle/repositories/standing-memories.reader';
import { DrizzleTeamMemoryUse } from '@memory/infrastructure/persistence/drizzle/repositories/team-memory-use.reader';
import { memorySubscribers } from '@memory/presentation/events/memory.subscribers';
import { MemoryReviewController } from '@memory/presentation/http/controllers/memory-review.controller';
import { MemorySetResourceController } from '@memory/presentation/http/controllers/memory-set-resource.controller';
import { RunMemoriesController } from '@memory/presentation/http/controllers/run-memories.controller';
import { RunnerMemoryFilesController } from '@memory/presentation/http/controllers/runner-memory-files.controller';
import { RunnerMemoryController } from '@memory/presentation/http/controllers/runner-memory.controller';
import { TeamMemorySetsController } from '@memory/presentation/http/controllers/team-memory-sets.controller';
import { TeamMemoryController } from '@memory/presentation/http/controllers/team-memory.controller';
import { CheckMemoryPullRequestsWorker } from '@memory/presentation/workers/check-memory-pull-requests.worker';
import type { Provider, Type } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { Leadership } from '@platform/redis/leadership';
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
import { IDEMPOTENT_CREATES } from '@shared-kernel/application/ports/idempotent-creates.port';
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
  INBOX_REQUESTS,
  type InboxRequestsPort,
} from '@work/application/ports/inbox-requests.port';
import { MEMORIES_BRIEFED_BEFORE } from '@work/application/ports/memories-briefed-before.port';
import { STATION_MEMORIES } from '@work/application/ports/station-memories.port';
import {
  TASK_LESSONS,
  type TaskLessonsPort,
} from '@work/application/ports/task-lessons.port';
import { TEAM_MEMORIES } from '@work/application/ports/team-memories.port';
import {
  WORK_RUN_LOOKUP,
  type WorkRunLookupPort,
} from '@work/application/ports/work-run-lookup.port';
import {
  WORK_TASK_LOOKUP,
  type WorkTaskLookupPort,
} from '@work/application/ports/work-task-lookup.port';

const MEMORY_EVENTS = Symbol('MEMORY_EVENTS');

export const MEMORY_CONTROLLERS: readonly Type[] = [
  MemoryReviewController,
  MemorySetResourceController,
  TeamMemoryController,
  TeamMemorySetsController,
  RunMemoriesController,
  RunnerMemoryController,
  RunnerMemoryFilesController,
];

const adapters: Provider[] = [
  {
    provide: WORK,
    inject: [WORK_RUN_LOOKUP, WORK_TASK_LOOKUP, TASK_LESSONS],
    useFactory: (
      runs: WorkRunLookupPort,
      tasks: WorkTaskLookupPort,
      lessons: TaskLessonsPort,
    ) => new Work(runs, tasks, lessons),
  },
  {
    provide: LINES,
    inject: [LINES_VIEW],
    useFactory: (lines: LinesViewPort) => new Lines(lines),
  },
  {
    provide: REVIEWS,
    inject: [INBOX_REQUESTS],
    useFactory: (inboxRequests: InboxRequestsPort) =>
      new Reviews(inboxRequests),
  },
  {
    provide: PEOPLE,
    inject: [WORKSPACE_ACCESS, PERSON_READER],
    useFactory: (access: WorkspaceAccessPort, people: PersonReaderPort) =>
      new People(access, people),
  },
  {
    provide: MEMORY_FOLDERS,
    inject: [REPOSITORY_CONTENTS],
    useFactory: (contents: RepositoryContentsPort) =>
      new MemoryFolders(contents),
  },
  {
    provide: MEMORY_PULL_REQUESTS,
    inject: [REPOSITORY_CONTENTS, PULL_REQUESTS],
    useFactory: (
      contents: RepositoryContentsPort,
      pullRequests: PullRequestPort,
    ) => new MemoryPullRequests(contents, pullRequests),
  },
  {
    provide: RUN_LINKS,
    inject: [ENV, WORKSPACE_DIRECTORY],
    useFactory: (env: Env, workspaces: WorkspaceDirectoryPort) =>
      new WebRunLinks(publicUrlOf(env), workspaces),
  },
  {
    provide: MEMORY_SET_COMPILER,
    useFactory: () => new MemorySetCompiler(new Sha256ContentHash()),
  },
  {
    provide: MEMORY_PROPOSAL_SETS,
    useClass: DrizzleMemoryProposalSetRepository,
  },
  { provide: MEMORY_SETS, useClass: DrizzleMemorySets },
  { provide: MEMORY_RETIREMENTS, useClass: DrizzleMemoryRetirements },
  { provide: STANDING_MEMORIES, useClass: DrizzleStandingMemories },
  { provide: MEMORY_RELEVANCE, useClass: DrizzleMemoryRelevance },
  { provide: MEMORY_USES, useClass: DrizzleMemoryUses },
  { provide: TEAM_MEMORY_USE, useClass: DrizzleTeamMemoryUse },
];

const services: Provider[] = [
  {
    provide: ApplicableMemories,
    inject: [STANDING_MEMORIES, MEMORY_RELEVANCE],
    useFactory: (
      standing: StandingMemoriesPort,
      relevance: MemoryRelevancePort,
    ) => new ApplicableMemories(standing, relevance),
  },
  {
    provide: PlannedMemoryReader,
    inject: [MEMORY_SET_COMPILER, LINES, CLOCK],
    useFactory: (
      compiler: MemorySetCompilerPort,
      lines: LinesPort,
      clock: ClockPort,
    ) => new PlannedMemoryReader(compiler, lines, clock),
  },
  {
    provide: MemoriesForBriefing,
    inject: [
      ApplicableMemories,
      MEMORY_RELEVANCE,
      MEMORY_USES,
      STANDING_MEMORIES,
      PlannedMemoryReader,
    ],
    useFactory: (
      applicable: ApplicableMemories,
      relevance: MemoryRelevancePort,
      uses: MemoryUsesPort,
      standing: StandingMemoriesPort,
      planned: PlannedMemoryReader,
    ) =>
      new MemoriesForBriefing(applicable, relevance, uses, standing, planned),
  },
  { provide: TEAM_MEMORIES, useExisting: MemoriesForBriefing },
  { provide: MEMORIES_BRIEFED_BEFORE, useExisting: MemoriesForBriefing },
  {
    provide: STATION_MEMORIES,
    inject: [STANDING_MEMORIES, PlannedMemoryReader],
    useFactory: (
      standing: StandingMemoriesPort,
      planned: PlannedMemoryReader,
    ) => new StationMemories(standing, planned),
  },
  {
    provide: EXPORTABLE_MEMORY_SETS,
    inject: [MEMORY_SETS],
    useFactory: (sets: MemorySetRepository) => new ExportableMemorySets(sets),
  },
  {
    provide: MemoryAccess,
    inject: [PEOPLE, WORK],
    useFactory: (people: PeoplePort, work: WorkPort) =>
      new MemoryAccess(people, work),
  },
  {
    provide: RunnerMemoryLoader,
    inject: [WORK],
    useFactory: (work: WorkPort) => new RunnerMemoryLoader(work),
  },
  {
    provide: RunProposing,
    inject: [
      RunnerMemoryLoader,
      WORK,
      MEMORY_PROPOSAL_SETS,
      TRANSACTION,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      loader: RunnerMemoryLoader,
      work: WorkPort,
      sets: MemoryProposalSetRepository,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) => new RunProposing(loader, work, sets, transaction, ids, clock),
  },
  {
    provide: MemoryDrafts,
    inject: [TEAM_DIRECTORY, MEMORY_SETS, LINES, MEMORY_PROPOSAL_SETS],
    useFactory: (
      teams: TeamDirectoryPort,
      sets: MemorySetRepository,
      lines: LinesPort,
      proposals: MemoryProposalSetRepository,
    ) => new MemoryDrafts(teams, sets, lines, proposals),
  },
  {
    provide: AlikeMemories,
    inject: [STANDING_MEMORIES, MEMORY_PROPOSAL_SETS, MEMORY_RELEVANCE],
    useFactory: (
      standing: StandingMemoriesPort,
      sets: MemoryProposalSetRepository,
      relevance: MemoryRelevancePort,
    ) => new AlikeMemories(standing, sets, relevance),
  },
  {
    provide: MemoryReviews,
    inject: [WORK, PEOPLE, MemoryDrafts, STANDING_MEMORIES, AlikeMemories],
    useFactory: (
      work: WorkPort,
      people: PeoplePort,
      drafts: MemoryDrafts,
      standing: StandingMemoriesPort,
      alike: AlikeMemories,
    ) => new MemoryReviews(work, people, drafts, standing, alike),
  },
  {
    provide: MemoryViews,
    inject: [MEMORY_USES, MEMORY_SETS],
    useFactory: (uses: MemoryUsesPort, sets: MemorySetRepository) =>
      new MemoryViews(uses, sets),
  },
  {
    provide: MemorySetResources,
    inject: [LINES, MEMORY_FOLDERS],
    useFactory: (lines: LinesPort, folders: MemoryFoldersPort) =>
      new MemorySetResources(lines, folders),
  },
  {
    provide: MemoryReactions,
    inject: [
      REVIEWS,
      MEMORY_PROPOSAL_SETS,
      MEMORY_SETS,
      MEMORY_RETIREMENTS,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      reviews: ReviewsPort,
      sets: MemoryProposalSetRepository,
      memorySets: MemorySetRepository,
      retirements: MemoryRetirementRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new MemoryReactions(
        reviews,
        sets,
        memorySets,
        retirements,
        transaction,
        clock,
      ),
  },
  {
    provide: RecordMemoryUses,
    inject: [MEMORY_USES, TRANSACTION, CLOCK],
    useFactory: (
      uses: MemoryUsesPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RecordMemoryUses(uses, transaction, clock),
  },
  {
    provide: RecordRunMemoryUses,
    inject: [RecordMemoryUses, WORK, STANDING_MEMORIES],
    useFactory: (
      recording: RecordMemoryUses,
      work: WorkPort,
      standing: StandingMemoriesPort,
    ) => new RecordRunMemoryUses(recording, work, standing),
  },
  {
    provide: RETIREMENT_PROPOSALS,
    inject: [
      STANDING_MEMORIES,
      MEMORY_SETS,
      MEMORY_RETIREMENTS,
      TRANSACTION,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      standing: StandingMemoriesPort,
      sets: MemorySetRepository,
      retirements: MemoryRetirementRepository,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) =>
      new RetirementProposals(
        standing,
        sets,
        retirements,
        transaction,
        ids,
        clock,
      ),
  },
  {
    provide: PROPOSED_MEMORIES,
    inject: [
      MEMORY_PROPOSAL_SETS,
      STANDING_MEMORIES,
      TRANSACTION,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      sets: MemoryProposalSetRepository,
      standing: StandingMemoriesPort,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) => new ProposedMemories(sets, standing, transaction, ids, clock),
  },
  {
    provide: DeleteMemoryProposalSet,
    inject: [MEMORY_PROPOSAL_SETS, CLOCK],
    useFactory: (sets: MemoryProposalSetRepository, clock: ClockPort) =>
      new DeleteMemoryProposalSet(sets, clock),
  },
  {
    provide: DeleteTeamMemories,
    inject: [MEMORY_SETS, TRANSACTION, CLOCK],
    useFactory: (
      sets: MemorySetRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new DeleteTeamMemories(sets, transaction, clock),
  },
];

const jobs: Provider[] = [
  {
    provide: DraftMemoryPullRequests,
    inject: [
      MEMORY_PROPOSAL_SETS,
      MEMORY_SETS,
      MEMORY_PULL_REQUESTS,
      RUN_LINKS,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      proposals: MemoryProposalSetRepository,
      sets: MemorySetRepository,
      pullRequests: MemoryPullRequestsPort,
      links: RunLinksPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new DraftMemoryPullRequests(
        proposals,
        sets,
        pullRequests,
        links,
        clock,
        transaction,
        logger,
        reports,
        telemetry,
      ),
  },
  {
    provide: DraftMemoryRetirements,
    inject: [
      MEMORY_RETIREMENTS,
      MEMORY_SETS,
      MEMORY_PULL_REQUESTS,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      retirements: MemoryRetirementRepository,
      sets: MemorySetRepository,
      pullRequests: MemoryPullRequestsPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new DraftMemoryRetirements(
        retirements,
        sets,
        pullRequests,
        clock,
        transaction,
        logger,
        reports,
        telemetry,
      ),
  },
  {
    provide: PendingJobWorker,
    inject: [DraftMemoryPullRequests, DraftMemoryRetirements, LOGGER],
    useFactory: (
      drafts: DraftMemoryPullRequests,
      retirements: DraftMemoryRetirements,
      logger: LoggerPort,
    ) => new PendingJobWorker([drafts, retirements], logger),
  },
  {
    provide: CheckMemoryPullRequests,
    inject: [
      MEMORY_PROPOSAL_SETS,
      MEMORY_RETIREMENTS,
      MEMORY_SETS,
      STANDING_MEMORIES,
      MEMORY_PULL_REQUESTS,
      MemoryReactions,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      sets: MemoryProposalSetRepository,
      retirements: MemoryRetirementRepository,
      memorySets: MemorySetRepository,
      memories: StandingMemoriesPort,
      pullRequests: MemoryPullRequestsPort,
      reactions: MemoryReactions,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new CheckMemoryPullRequests(
        sets,
        retirements,
        memorySets,
        memories,
        pullRequests,
        reactions,
        transaction,
        clock,
        logger,
      ),
  },
  {
    provide: CheckMemoryPullRequestsWorker,
    inject: [CheckMemoryPullRequests, Leadership, LOGGER],
    useFactory: (
      checking: CheckMemoryPullRequests,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new CheckMemoryPullRequestsWorker(checking, leadership, logger),
  },
];

const resourceHandlers: Provider[] = [
  ...bindCommandHandler(CreateMemorySetCommand, CreateMemorySetHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    MEMORY_SET_COMPILER,
    MemorySetResources,
    MEMORY_SETS,
    IDEMPOTENT_CREATES,
    ID_GENERATOR,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindCommandHandler(UpdateMemorySetCommand, UpdateMemorySetHandler, [
    WORKSPACE_ACCESS,
    MEMORY_SET_COMPILER,
    MemorySetResources,
    MEMORY_SETS,
    ID_GENERATOR,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindCommandHandler(DeleteMemorySetCommand, DeleteMemorySetHandler, [
    WORKSPACE_ACCESS,
    MEMORY_SETS,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindQueryHandler(ReadMemorySetQuery, ReadMemorySetHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    MEMORY_SETS,
    MemorySetResources,
  ]),
  ...bindQueryHandler(ImportMemorySetQuery, ImportMemorySetHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    MEMORY_SETS,
    MemorySetResources,
  ]),
  ...bindQueryHandler(ListMemorySetsQuery, ListMemorySetsHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    MEMORY_SETS,
    MemorySetResources,
  ]),
  ...bindQueryHandler(CheckMemorySetQuery, CheckMemorySetHandler, [
    WORKSPACE_ACCESS,
    MEMORY_SET_COMPILER,
    MemorySetResources,
  ]),
];

const handlers: Provider[] = [
  ...bindCommandHandler(AcceptMemoryCommand, AcceptMemoryHandler, [
    MemoryAccess,
    MEMORY_PROPOSAL_SETS,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindCommandHandler(RejectMemoryCommand, RejectMemoryHandler, [
    MemoryAccess,
    MEMORY_PROPOSAL_SETS,
    MEMORY_PULL_REQUESTS,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindQueryHandler(ReadMemoryFilesQuery, ReadMemoryFilesHandler, [
    RunnerMemoryLoader,
    ApplicableMemories,
    WORK,
    PlannedMemoryReader,
  ]),
  ...bindQueryHandler(ListTeamMemoriesQuery, ListTeamMemoriesHandler, [
    MemoryAccess,
    STANDING_MEMORIES,
    MemoryViews,
  ]),
  ...bindQueryHandler(ListTeamMemorySetsQuery, ListTeamMemorySetsHandler, [
    MemoryAccess,
    MEMORY_SETS,
    MemorySetResources,
  ]),
  ...bindQueryHandler(ReadRunMemoriesQuery, ReadRunMemoriesHandler, [
    MemoryAccess,
    WORK,
    STANDING_MEMORIES,
    MEMORY_PROPOSAL_SETS,
    MEMORY_USES,
    MemoryReviews,
    MemoryViews,
    REVIEWS,
  ]),
  ...bindQueryHandler(ReadMemoryReviewQuery, ReadMemoryReviewHandler, [
    MemoryAccess,
    MEMORY_PROPOSAL_SETS,
    MemoryReviews,
  ]),
  ...bindQueryHandler(RecallMemoriesQuery, RecallMemoriesHandler, [
    RunnerMemoryLoader,
    ApplicableMemories,
    MemoryViews,
    PlannedMemoryReader,
  ]),
  ...bindQueryHandler(RecallMemoryQuery, RecallMemoryHandler, [
    RunnerMemoryLoader,
    ApplicableMemories,
    MemoryViews,
    PlannedMemoryReader,
  ]),
  ...bindCommandHandler(RecordRecallCommand, RecordRecallHandler, [
    RunnerMemoryLoader,
    STANDING_MEMORIES,
    RecordMemoryUses,
  ]),
  ...bindCommandHandler(RecordDeliveryCommand, RecordDeliveryHandler, [
    RunnerMemoryLoader,
    STANDING_MEMORIES,
    RecordMemoryUses,
  ]),
  ...bindCommandHandler(RememberCommand, RememberHandler, [RunProposing]),
  ...bindCommandHandler(ForgetCommand, ForgetHandler, [
    RunProposing,
    STANDING_MEMORIES,
  ]),
  ...bindCommandHandler(LearnCommand, LearnHandler, [
    RunnerMemoryLoader,
    WORK,
    MEMORY_PROPOSAL_SETS,
    STANDING_MEMORIES,
    AlikeMemories,
    TRANSACTION,
    ID_GENERATOR,
    CLOCK,
  ]),
  ...bindQueryHandler(ReadProposedMemoryQuery, ReadProposedMemoryHandler, [
    RunnerMemoryLoader,
    MEMORY_PROPOSAL_SETS,
    MemoryReviews,
  ]),
];

const events: Provider[] = [
  {
    provide: MEMORY_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      EventSubscribers,
      DeleteMemoryProposalSet,
      DeleteTeamMemories,
      MemoryReactions,
      RecordRunMemoryUses,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      subscribers: EventSubscribers,
      deleting: DeleteMemoryProposalSet,
      deletingMemories: DeleteTeamMemories,
      reactions: MemoryReactions,
      recording: RecordRunMemoryUses,
    ) => {
      types.register('memory', MEMORY_PAYLOAD_TYPES);
      mappers.register(MEMORY_EVENT_MAPPERS);
      subscribers.register(
        memorySubscribers(deleting, deletingMemories, reactions, recording),
      );
      return true;
    },
  },
];

export const MEMORY_PROVIDERS: readonly Provider[] = [
  ...adapters,
  ...services,
  ...jobs,
  ...resourceHandlers,
  ...handlers,
  ...events,
];
