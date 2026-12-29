import { ConnectGitHubCommand } from '@github/application/commands/connect-github.command';
import { ConnectGitHubHandler } from '@github/application/commands/handlers/connect-github.handler';
import { StarSpotlightHandler } from '@github/application/commands/handlers/star-spotlight.handler';
import { StarSpotlightCommand } from '@github/application/commands/star-spotlight.command';
import { GITHUB_EVENT_MAPPERS } from '@github/application/integration-events/github.event-mappers';
import {
  APP_HOOK_DELIVERIES,
  type AppHookDeliveriesPort,
} from '@github/application/ports/app-hook-deliveries.port';
import {
  BRANCH_ACTIVITY,
  type BranchActivityPort,
} from '@github/application/ports/branch-activity.port';
import { BRANCH_PUSHES } from '@github/application/ports/branch-pushes.port';
import {
  CHECK_RUNS,
  type CheckRunsPort,
} from '@github/application/ports/check-runs.port';
import type { GitHubAppPort } from '@github/application/ports/github-app.port';
import { GITHUB_APP } from '@github/application/ports/github-app.port';
import { GITHUB_MENTIONS } from '@github/application/ports/github-mentions.port';
import { GITHUB_WEBHOOKS } from '@github/application/ports/github-webhooks.port';
import { INSTALLATION_ADMINISTRATION } from '@github/application/ports/installation-administration.port';
import { INSTALLATION_PERMISSIONS } from '@github/application/ports/installation-permissions.port';
import { INSTALLATION_REPOSITORIES } from '@github/application/ports/installation-repositories.port';
import {
  INSTALLATIONS,
  type InstallationsPort,
} from '@github/application/ports/installations.port';
import { MISSED_HOOK_DELIVERIES } from '@github/application/ports/missed-hook-deliveries.port';
import { PAST_REVIEWS } from '@github/application/ports/past-reviews.port';
import { PULL_REQUEST_COMMENTS } from '@github/application/ports/pull-request-comments.port';
import { PULL_REQUEST_REACTIONS } from '@github/application/ports/pull-request-reactions.port';
import { PULL_REQUEST_RECONCILIATION } from '@github/application/ports/pull-request-reconciliation.port';
import { PULL_REQUEST_REVIEWS } from '@github/application/ports/pull-request-reviews.port';
import { PULL_REQUEST_SUMMARIES } from '@github/application/ports/pull-request-summaries.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import { REACHABLE_INSTALLATIONS } from '@github/application/ports/reachable-installations.port';
import {
  REPOSITORY_ACCESS,
  RepositoryAccessPort,
} from '@github/application/ports/repository-access.port';
import {
  REPOSITORY_COLLABORATORS,
  type RepositoryCollaboratorsPort,
} from '@github/application/ports/repository-collaborators.port';
import { REPOSITORY_CONTENTS } from '@github/application/ports/repository-contents.port';
import { REPOSITORY_GIT } from '@github/application/ports/repository-git.port';
import {
  REPOSITORY_SETTINGS,
  type RepositorySettingsPort,
} from '@github/application/ports/repository-settings.port';
import { REPOSITORY_STARS } from '@github/application/ports/repository-stars.port';
import {
  REPOSITORY_VISIBILITY_STORE,
  type RepositoryVisibilityStorePort,
} from '@github/application/ports/repository-visibility-store.port';
import { REPOSITORY_VISIBILITY } from '@github/application/ports/repository-visibility.port';
import { REVIEW_COMMENTS } from '@github/application/ports/review-comments.port';
import { REVIEW_DISMISSALS } from '@github/application/ports/review-dismissals.port';
import {
  REVIEWS_REQUESTING_CHANGES,
  type ReviewsRequestingChangesPort,
} from '@github/application/ports/reviews-requesting-changes.port';
import {
  SUBMITTED_REVIEWS,
  type SubmittedReviewsPort,
} from '@github/application/ports/submitted-reviews.port';
import {
  WEBHOOK_PARSER,
  type WebhookParserPort,
} from '@github/application/ports/webhook-parser.port';
import {
  WEBHOOK_SIGNATURE,
  type WebhookSignaturePort,
} from '@github/application/ports/webhook-signature.port';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { ListGitHubInstallationsHandler } from '@github/application/queries/handlers/list-github-installations.handler';
import { ListRepositoriesHandler } from '@github/application/queries/handlers/list-repositories.handler';
import { ReadGitHubHandler } from '@github/application/queries/handlers/read-github.handler';
import { ReadSpotlightStarHandler } from '@github/application/queries/handlers/read-spotlight-star.handler';
import { ListGitHubInstallationsQuery } from '@github/application/queries/list-github-installations.query';
import { ListRepositoriesQuery } from '@github/application/queries/list-repositories.query';
import { ReadGitHubQuery } from '@github/application/queries/read-github.query';
import { ReadSpotlightStarQuery } from '@github/application/queries/read-spotlight-star.query';
import { AuthorBelonging } from '@github/application/services/author-belonging.service';
import { BranchPushes } from '@github/application/services/branch-pushes.service';
import { GitHubMentions } from '@github/application/services/github-mentions.service';
import { GitHubWebhooks } from '@github/application/services/github-webhooks.service';
import { HookRedeliveries } from '@github/application/services/hook-redeliveries.service';
import { InfrastructureReruns } from '@github/application/services/infrastructure-reruns.service';
import { Installations } from '@github/application/services/installations.service';
import { PastReviews } from '@github/application/services/past-reviews.service';
import { PullRequestMergeability } from '@github/application/services/pull-request-mergeability.service';
import { PullRequestReconciliation } from '@github/application/services/pull-request-reconciliation.service';
import { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import { RepositoryVisibilities } from '@github/application/services/repository-visibility.service';
import { ReviewDismissals } from '@github/application/services/review-dismissals.service';
import { StoredPullRequestSummaries } from '@github/application/services/stored-pull-request-summaries.service';
import { WorkspaceConnections } from '@github/application/services/workspace-connections.service';
import { GITHUB_PAYLOAD_TYPES } from '@github/infrastructure/events/github-payload-types';
import { GitHubAppHookDeliveries } from '@github/infrastructure/github/github-app-hook-deliveries';
import { GitHubAppAccess } from '@github/infrastructure/github/github-app.access';
import { GitHubAppIdentity } from '@github/infrastructure/github/github-app.identity';
import { GitHubBranchActivity } from '@github/infrastructure/github/github-branch-activity';
import { GitHubCheckRuns } from '@github/infrastructure/github/github-check-runs';
import { GitHubGitTransport } from '@github/infrastructure/github/github-git.transport';
import { GitHubInstallationRepositories } from '@github/infrastructure/github/github-installation-repositories';
import { GitHubInstallationAdministration } from '@github/infrastructure/github/github-installation.administration';
import { GitHubPullRequestComments } from '@github/infrastructure/github/github-pull-request-comments';
import { GitHubPullRequestReactions } from '@github/infrastructure/github/github-pull-request-reactions';
import { GitHubPullRequestReviews } from '@github/infrastructure/github/github-pull-request-reviews';
import { GitHubPullRequests } from '@github/infrastructure/github/github-pull-requests';
import { GitHubReachableInstallations } from '@github/infrastructure/github/github-reachable-installations';
import { GitHubRepositoryCollaborators } from '@github/infrastructure/github/github-repository-collaborators';
import { GitHubRepositoryContents } from '@github/infrastructure/github/github-repository-contents';
import { GitHubRepositorySettings } from '@github/infrastructure/github/github-repository-settings';
import { GitHubRepositoryStars } from '@github/infrastructure/github/github-repository-stars';
import { GitHubReviewComments } from '@github/infrastructure/github/github-review-comments';
import { GitHubSubmittedReviews } from '@github/infrastructure/github/github-submitted-reviews';
import { GitHubWebhookSignature } from '@github/infrastructure/github/github-webhook.signature';
import { DrizzleRepositoryVisibilityLedger } from '@github/infrastructure/persistence/drizzle/ledgers/repository-visibility.ledger';
import { DrizzleGitHubConnectionReader } from '@github/infrastructure/persistence/drizzle/readers/github-connection.reader';
import { DrizzlePullRequestSummaryReader } from '@github/infrastructure/persistence/drizzle/readers/pull-request-summary.reader';
import { DrizzleReviewsRequestingChanges } from '@github/infrastructure/persistence/drizzle/readers/reviews-requesting-changes.reader';
import { DrizzleGitHubConnections } from '@github/infrastructure/persistence/drizzle/repositories/github-connection.repository';
import { DrizzlePullRequests } from '@github/infrastructure/persistence/drizzle/repositories/pull-request.repository';
import { HookDeliveryGauges } from '@github/infrastructure/telemetry/hook-delivery-gauges';
import { GitHubWebhookParser } from '@github/infrastructure/webhooks/github-webhook.parser';
import { githubSubscribers } from '@github/presentation/events/github.subscribers';
import { GitHubConnectionController } from '@github/presentation/http/controllers/github-connection.controller';
import { RepositoryController } from '@github/presentation/http/controllers/repository.controller';
import { SpotlightStarController } from '@github/presentation/http/controllers/spotlight-star.controller';
import { InfrastructureRerunsWorker } from '@github/presentation/workers/infrastructure-reruns.worker';
import { PullRequestMergeabilityWorker } from '@github/presentation/workers/pull-request-mergeability.worker';
import { PurgePullRequestsWorker } from '@github/presentation/workers/purge-pull-requests.worker';
import { RedeliverHookDeliveriesWorker } from '@github/presentation/workers/redeliver-hook-deliveries.worker';
import {
  LINKED_ACCOUNTS,
  type LinkedAccountsPort,
} from '@identity/application/ports/linked-accounts.port';
import { WORKSPACE_ACCESS } from '@identity/application/ports/workspace-access.port';
import { WORKSPACE_READER } from '@identity/application/ports/workspace-reader.port';
import type { Provider, Type } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import { type Env } from '@platform/config/env.schema';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { Leadership } from '@platform/redis/leadership';
import {
  CLOCK,
  type ClockPort,
  WALL_CLOCK,
} from '@shared-kernel/application/ports/clock.port';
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
  ENTRIES_APART,
  type EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';

const GITHUB_EVENTS = Symbol('GITHUB_EVENTS');

export const GITHUB_CONTROLLERS: readonly Type[] = [
  RepositoryController,
  GitHubConnectionController,
  SpotlightStarController,
];

export const GITHUB_PROVIDERS: readonly Provider[] = [
  {
    provide: GITHUB_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      EventSubscribers,
      PullRequestSync,
      WorkspaceConnections,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      subscribers: EventSubscribers,
      sync: PullRequestSync,
      connections: WorkspaceConnections,
    ) => {
      types.register('github', GITHUB_PAYLOAD_TYPES);
      mappers.register(GITHUB_EVENT_MAPPERS);
      subscribers.register(githubSubscribers(sync, connections));
      return true;
    },
  },

  DrizzlePullRequests,

  DrizzlePullRequestSummaryReader,

  {
    provide: PULL_REQUEST_SUMMARIES,
    inject: [DrizzlePullRequestSummaryReader],
    useFactory: (reader: DrizzlePullRequestSummaryReader) =>
      new StoredPullRequestSummaries(reader),
  },

  {
    provide: PULL_REQUEST_RECONCILIATION,
    inject: [DrizzlePullRequests, PULL_REQUESTS, TRANSACTION, CLOCK, LOGGER],
    useFactory: (
      pullRequests: DrizzlePullRequests,
      github: PullRequestPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new PullRequestReconciliation(
        pullRequests,
        github,
        transaction,
        clock,
        logger,
      ),
  },

  {
    provide: PullRequestSync,
    inject: [
      DrizzlePullRequests,
      DrizzleGitHubConnections,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      pullRequests: DrizzlePullRequests,
      connections: DrizzleGitHubConnections,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new PullRequestSync(
        pullRequests,
        connections,
        transaction,
        clock,
        logger,
      ),
  },

  {
    provide: PullRequestMergeability,
    inject: [
      DrizzlePullRequests,
      DrizzleGitHubConnections,
      PULL_REQUESTS,
      BRANCH_PUSHES,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      pullRequests: DrizzlePullRequests,
      connections: DrizzleGitHubConnections,
      github: PullRequestPort,
      pushes: BranchPushes,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new PullRequestMergeability(
        pullRequests,
        connections,
        github,
        pushes,
        transaction,
        clock,
        logger,
      ),
  },

  {
    provide: PullRequestMergeabilityWorker,
    inject: [PullRequestMergeability, Leadership, LOGGER],
    useFactory: (
      mergeability: PullRequestMergeability,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new PullRequestMergeabilityWorker(mergeability, leadership, logger),
  },

  {
    provide: PurgePullRequestsWorker,
    inject: [PullRequestSync, LOGGER],
    useFactory: (sync: PullRequestSync, logger: LoggerPort) =>
      new PurgePullRequestsWorker(sync, logger),
  },

  {
    provide: InfrastructureReruns,
    inject: [
      DrizzlePullRequests,
      CHECK_RUNS,
      TRANSACTION,
      CLOCK,
      LOGGER,
      ENTRIES_APART,
    ],
    useFactory: (
      pullRequests: DrizzlePullRequests,
      checkRuns: CheckRunsPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
      apart: EntriesApartOf,
    ) =>
      new InfrastructureReruns(
        pullRequests,
        checkRuns,
        transaction,
        clock,
        logger,
        apart,
      ),
  },

  {
    provide: InfrastructureRerunsWorker,
    inject: [InfrastructureReruns, Leadership, LOGGER],
    useFactory: (
      reruns: InfrastructureReruns,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new InfrastructureRerunsWorker(reruns, leadership, logger),
  },

  {
    provide: APP_HOOK_DELIVERIES,
    inject: [ENV],
    useFactory: (env: Env) => new GitHubAppHookDeliveries(env),
  },

  {
    provide: HookRedeliveries,
    inject: [APP_HOOK_DELIVERIES, WALL_CLOCK, LOGGER, TELEMETRY],
    useFactory: (
      deliveries: AppHookDeliveriesPort,
      clock: ClockPort,
      logger: LoggerPort,
      telemetry: TelemetryPort,
    ) => new HookRedeliveries(deliveries, clock, logger, telemetry),
  },

  { provide: MISSED_HOOK_DELIVERIES, useExisting: HookRedeliveries },

  {
    provide: RedeliverHookDeliveriesWorker,
    inject: [HookRedeliveries, ENV, Leadership, LOGGER],
    useFactory: (
      redeliveries: HookRedeliveries,
      env: Env,
      leadership: Leadership,
      logger: LoggerPort,
    ) =>
      new RedeliverHookDeliveriesWorker(
        redeliveries,
        env.GITHUB_WEBHOOK_SECRET !== '',
        leadership,
        logger,
      ),
  },

  HookDeliveryGauges,

  {
    provide: PULL_REQUEST_COMMENTS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubPullRequestComments(access),
  },
  {
    provide: PULL_REQUEST_REACTIONS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubPullRequestReactions(access),
  },

  {
    provide: PULL_REQUEST_REVIEWS,
    inject: [REPOSITORY_ACCESS, LINKED_ACCOUNTS],
    useFactory: (access: RepositoryAccessPort, accounts: LinkedAccountsPort) =>
      new GitHubPullRequestReviews(access, accounts),
  },

  {
    provide: WorkspaceConnections,
    inject: [DrizzleGitHubConnections, DrizzleGitHubConnectionReader],
    useFactory: (
      connections: DrizzleGitHubConnections,
      reader: DrizzleGitHubConnectionReader,
    ) => new WorkspaceConnections(connections, reader),
  },

  { provide: WORKSPACE_CONNECTIONS, useExisting: WorkspaceConnections },

  {
    provide: WEBHOOK_SIGNATURE,
    inject: [ENV],
    useFactory: (env: Env) => new GitHubWebhookSignature(env),
  },

  DrizzleGitHubConnections,
  DrizzleGitHubConnectionReader,

  {
    provide: WEBHOOK_PARSER,
    useFactory: () => new GitHubWebhookParser(),
  },

  {
    provide: GITHUB_WEBHOOKS,
    inject: [
      WEBHOOK_PARSER,
      WEBHOOK_SIGNATURE,
      DrizzleGitHubConnections,
      PullRequestSync,
      LOGGER,
      CHECK_RUNS,
      RepositoryVisibilities,
      PullRequestMergeability,
      REPOSITORY_COLLABORATORS,
    ],
    useFactory: (
      parser: WebhookParserPort,
      signature: WebhookSignaturePort,
      connections: DrizzleGitHubConnections,
      sync: PullRequestSync,
      logger: LoggerPort,
      checkRuns: CheckRunsPort,
      visibilities: RepositoryVisibilities,
      mergeability: PullRequestMergeability,
      collaborators: RepositoryCollaboratorsPort,
    ) =>
      new GitHubWebhooks(
        parser,
        signature,
        connections,
        sync,
        logger,
        checkRuns,
        visibilities,
        mergeability,
        collaborators,
      ),
  },

  DrizzleRepositoryVisibilityLedger,
  {
    provide: REPOSITORY_VISIBILITY_STORE,
    useExisting: DrizzleRepositoryVisibilityLedger,
  },

  {
    provide: RepositoryVisibilities,
    inject: [
      REPOSITORY_VISIBILITY_STORE,
      REPOSITORY_SETTINGS,
      CLOCK,
      LOGGER,
      TELEMETRY,
    ],
    useFactory: (
      store: RepositoryVisibilityStorePort,
      settings: RepositorySettingsPort,
      clock: ClockPort,
      logger: LoggerPort,
      telemetry: TelemetryPort,
    ) => new RepositoryVisibilities(store, settings, clock, logger, telemetry),
  },

  { provide: REPOSITORY_VISIBILITY, useExisting: RepositoryVisibilities },

  {
    provide: INSTALLATIONS,
    inject: [DrizzleGitHubConnectionReader],
    useFactory: (reader: DrizzleGitHubConnectionReader) =>
      new Installations(reader),
  },

  {
    provide: INSTALLATION_ADMINISTRATION,
    inject: [ENV, LINKED_ACCOUNTS],
    useFactory: (env: Env, accounts: LinkedAccountsPort) =>
      new GitHubInstallationAdministration(env, accounts),
  },

  {
    provide: REPOSITORY_STARS,
    inject: [LINKED_ACCOUNTS],
    useFactory: (accounts: LinkedAccountsPort) =>
      new GitHubRepositoryStars(accounts),
  },

  {
    provide: REACHABLE_INSTALLATIONS,
    inject: [LINKED_ACCOUNTS],
    useFactory: (accounts: LinkedAccountsPort) =>
      new GitHubReachableInstallations(accounts),
  },

  {
    provide: REPOSITORY_ACCESS,
    inject: [ENV, INSTALLATIONS],
    useFactory: (env: Env, installations: InstallationsPort) =>
      new GitHubAppAccess(env, installations),
  },

  { provide: INSTALLATION_PERMISSIONS, useExisting: REPOSITORY_ACCESS },

  {
    provide: GITHUB_MENTIONS,
    inject: [GITHUB_APP],
    useFactory: (app: GitHubAppPort) =>
      new GitHubMentions(new GitHubWebhookParser(), app),
  },

  {
    provide: GITHUB_APP,
    inject: [ENV],
    useFactory: (env: Env) => new GitHubAppIdentity(env),
  },

  {
    provide: PULL_REQUESTS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubPullRequests(access),
  },

  {
    provide: BRANCH_ACTIVITY,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubBranchActivity(access),
  },

  DrizzleReviewsRequestingChanges,
  {
    provide: REVIEWS_REQUESTING_CHANGES,
    useExisting: DrizzleReviewsRequestingChanges,
  },

  {
    provide: SUBMITTED_REVIEWS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubSubmittedReviews(access),
  },

  {
    provide: PAST_REVIEWS,
    inject: [
      REVIEWS_REQUESTING_CHANGES,
      SUBMITTED_REVIEWS,
      REPOSITORY_COLLABORATORS,
      LOGGER,
    ],
    useFactory: (
      kept: ReviewsRequestingChangesPort,
      github: SubmittedReviewsPort,
      collaborators: RepositoryCollaboratorsPort,
      logger: LoggerPort,
    ) =>
      new PastReviews(kept, github, new AuthorBelonging(collaborators, logger)),
  },

  {
    provide: REVIEW_DISMISSALS,
    inject: [DrizzlePullRequests],
    useFactory: (pullRequests: DrizzlePullRequests) =>
      new ReviewDismissals(pullRequests),
  },

  {
    provide: BRANCH_PUSHES,
    inject: [PULL_REQUESTS, BRANCH_ACTIVITY, REPOSITORY_SETTINGS],
    useFactory: (
      pullRequests: PullRequestPort,
      activity: BranchActivityPort,
      settings: RepositorySettingsPort,
    ) => new BranchPushes(pullRequests, activity, settings),
  },

  {
    provide: REPOSITORY_SETTINGS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubRepositorySettings(access),
  },

  {
    provide: REPOSITORY_COLLABORATORS,
    inject: [REPOSITORY_ACCESS, CLOCK],
    useFactory: (access: RepositoryAccessPort, clock: ClockPort) =>
      new GitHubRepositoryCollaborators(access, clock),
  },

  {
    provide: CHECK_RUNS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) => new GitHubCheckRuns(access),
  },

  {
    provide: REVIEW_COMMENTS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubReviewComments(access),
  },

  {
    provide: INSTALLATION_REPOSITORIES,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubInstallationRepositories(access),
  },

  {
    provide: REPOSITORY_CONTENTS,
    inject: [REPOSITORY_ACCESS],
    useFactory: (access: RepositoryAccessPort) =>
      new GitHubRepositoryContents(access),
  },

  {
    provide: REPOSITORY_GIT,
    inject: [REPOSITORY_ACCESS, LOGGER],
    useFactory: (access: RepositoryAccessPort, logger: LoggerPort) =>
      new GitHubGitTransport(access, logger),
  },

  ...bindQueryHandler(ListRepositoriesQuery, ListRepositoriesHandler, [
    WORKSPACE_READER,
    WORKSPACE_CONNECTIONS,
    INSTALLATION_REPOSITORIES,
  ]),

  ...bindQueryHandler(ReadGitHubQuery, ReadGitHubHandler, [
    WORKSPACE_READER,
    WORKSPACE_CONNECTIONS,
    GITHUB_APP,
  ]),

  ...bindQueryHandler(
    ListGitHubInstallationsQuery,
    ListGitHubInstallationsHandler,
    [
      WORKSPACE_READER,
      WORKSPACE_ACCESS,
      REACHABLE_INSTALLATIONS,
      DrizzleGitHubConnectionReader,
    ],
  ),

  ...bindQueryHandler(ReadSpotlightStarQuery, ReadSpotlightStarHandler, [
    REPOSITORY_STARS,
  ]),

  ...bindCommandHandler(StarSpotlightCommand, StarSpotlightHandler, [
    REPOSITORY_STARS,
  ]),

  ...bindCommandHandler(ConnectGitHubCommand, ConnectGitHubHandler, [
    WORKSPACE_ACCESS,
    WORKSPACE_READER,
    DrizzleGitHubConnections,
    INSTALLATION_ADMINISTRATION,
    TRANSACTION,
  ]),
];
