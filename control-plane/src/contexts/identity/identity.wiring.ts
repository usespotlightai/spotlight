import { AcceptInviteCommand } from '@identity/application/commands/accept-invite.command';
import { AddTeamMemberCommand } from '@identity/application/commands/add-team-member.command';
import { AddUserEmailCommand } from '@identity/application/commands/add-user-email.command';
import {
  RemoveAvatarCommand,
  SetAvatarCommand,
} from '@identity/application/commands/avatar.commands';
import { ChangeMemberRoleCommand } from '@identity/application/commands/change-member-role.command';
import { CreateTeamCommand } from '@identity/application/commands/create-team.command';
import { CreateWorkspaceWithTeamCommand } from '@identity/application/commands/create-workspace-with-team.command';
import { CreateWorkspaceCommand } from '@identity/application/commands/create-workspace.command';
import { DeleteTeamCommand } from '@identity/application/commands/delete-team.command';
import { DeleteWorkspaceCommand } from '@identity/application/commands/delete-workspace.command';
import { ExchangeWorkloadTokenCommand } from '@identity/application/commands/exchange-workload-token.command';
import { AcceptInviteHandler } from '@identity/application/commands/handlers/accept-invite.handler';
import { AddTeamMemberHandler } from '@identity/application/commands/handlers/add-team-member.handler';
import { AddUserEmailHandler } from '@identity/application/commands/handlers/add-user-email.handler';
import { ChangeMemberRoleHandler } from '@identity/application/commands/handlers/change-member-role.handler';
import { CreateOidcTrustHandler } from '@identity/application/commands/handlers/create-oidc-trust.handler';
import { CreateTeamHandler } from '@identity/application/commands/handlers/create-team.handler';
import { CreateWorkspaceTokenHandler } from '@identity/application/commands/handlers/create-workspace-token.handler';
import { CreateWorkspaceWithTeamHandler } from '@identity/application/commands/handlers/create-workspace-with-team.handler';
import { CreateWorkspaceHandler } from '@identity/application/commands/handlers/create-workspace.handler';
import { DeleteOidcTrustHandler } from '@identity/application/commands/handlers/delete-oidc-trust.handler';
import { DeleteTeamHandler } from '@identity/application/commands/handlers/delete-team.handler';
import { DeleteWorkspaceTokenHandler } from '@identity/application/commands/handlers/delete-workspace-token.handler';
import { DeleteWorkspaceHandler } from '@identity/application/commands/handlers/delete-workspace.handler';
import { ExchangeWorkloadTokenHandler } from '@identity/application/commands/handlers/exchange-workload-token.handler';
import { InviteToWorkspaceHandler } from '@identity/application/commands/handlers/invite-to-workspace.handler';
import { LeaveWorkspaceHandler } from '@identity/application/commands/handlers/leave-workspace.handler';
import { RemoveAvatarHandler } from '@identity/application/commands/handlers/remove-avatar.handler';
import { RemoveUserEmailHandler } from '@identity/application/commands/handlers/remove-user-email.handler';
import { ResendInviteHandler } from '@identity/application/commands/handlers/resend-invite.handler';
import { ResendUserEmailVerificationHandler } from '@identity/application/commands/handlers/resend-user-email-verification.handler';
import { RevokeInviteHandler } from '@identity/application/commands/handlers/revoke-invite.handler';
import { SetAvatarHandler } from '@identity/application/commands/handlers/set-avatar.handler';
import { SuspendMemberHandler } from '@identity/application/commands/handlers/suspend-member.handler';
import { UnsuspendMemberHandler } from '@identity/application/commands/handlers/unsuspend-member.handler';
import { UpdateOidcTrustHandler } from '@identity/application/commands/handlers/update-oidc-trust.handler';
import { UpdateTeamHandler } from '@identity/application/commands/handlers/update-team.handler';
import { UpdateWorkspaceTokenHandler } from '@identity/application/commands/handlers/update-workspace-token.handler';
import { UpdateWorkspaceHandler } from '@identity/application/commands/handlers/update-workspace.handler';
import { VerifyUserEmailHandler } from '@identity/application/commands/handlers/verify-user-email.handler';
import { InviteToWorkspaceCommand } from '@identity/application/commands/invite-to-workspace.command';
import { LeaveWorkspaceCommand } from '@identity/application/commands/leave-workspace.command';
import {
  CreateOidcTrustCommand,
  DeleteOidcTrustCommand,
  UpdateOidcTrustCommand,
} from '@identity/application/commands/oidc-trust.commands';
import { RemoveUserEmailCommand } from '@identity/application/commands/remove-user-email.command';
import { ResendInviteCommand } from '@identity/application/commands/resend-invite.command';
import { ResendUserEmailVerificationCommand } from '@identity/application/commands/resend-user-email-verification.command';
import { RevokeInviteCommand } from '@identity/application/commands/revoke-invite.command';
import { SuspendMemberCommand } from '@identity/application/commands/suspend-member.command';
import { UnsuspendMemberCommand } from '@identity/application/commands/unsuspend-member.command';
import { UpdateTeamCommand } from '@identity/application/commands/update-team.command';
import { UpdateWorkspaceCommand } from '@identity/application/commands/update-workspace.command';
import { VerifyUserEmailCommand } from '@identity/application/commands/verify-user-email.command';
import {
  CreateWorkspaceTokenCommand,
  DeleteWorkspaceTokenCommand,
  UpdateWorkspaceTokenCommand,
} from '@identity/application/commands/workspace-token.commands';
import { IDENTITY_EVENT_MAPPERS } from '@identity/application/integration-events/identity.event-mappers';
import { IDENTITY_EVENT_MATCHERS } from '@identity/application/integration-events/identity.event-matchers';
import {
  AVATAR_IMAGES,
  type AvatarImagesPort,
} from '@identity/application/ports/avatar-images.port';
import { CONFIGURATION_AS_CODE } from '@identity/application/ports/configuration-as-code.port';
import {
  CONFIGURATION_AUDIT,
  type ConfigurationAuditPort,
} from '@identity/application/ports/configuration-audit.port';
import { CONTENT_HASH } from '@identity/application/ports/content-hash.port';
import { EMAIL_OWNERS } from '@identity/application/ports/email-owners.port';
import { IDENTITY_DEFINITIONS } from '@identity/application/ports/identity-definitions.port';
import {
  IDENTITY_RESOURCES,
  type IdentityResourcesPort,
} from '@identity/application/ports/identity-resources.port';
import {
  INVITE_MAIL,
  type InviteMailPort,
} from '@identity/application/ports/invite-mail.port';
import { INVITE_READER } from '@identity/application/ports/invite-reader.port';
import { MEMBER_DIRECTORY } from '@identity/application/ports/member-directory.port';
import {
  MEMBER_LOOKUP,
  type MemberLookupPort,
} from '@identity/application/ports/member-lookup.port';
import {
  MEMBER_MAIL,
  type MemberMailPort,
} from '@identity/application/ports/member-mail.port';
import { MEMBER_READER } from '@identity/application/ports/member-reader.port';
import { OIDC_TRUST_CONFIGURATION } from '@identity/application/ports/oidc-trust-configuration.port';
import { OIDC_TRUST_READER } from '@identity/application/ports/oidc-trust-reader.port';
import {
  OIDC_TRUST_USAGE,
  type OidcTrustUsagePort,
} from '@identity/application/ports/oidc-trust-usage.port';
import {
  PERSON_READER,
  type PersonReaderPort,
} from '@identity/application/ports/person-reader.port';
import {
  SIGNUP_SURVEYS,
  type SignupSurveysPort,
} from '@identity/application/ports/signup-surveys.port';
import { SUSPENDED_MEMBERS } from '@identity/application/ports/suspended-members.port';
import { TEAM_DEPENDENTS } from '@identity/application/ports/team-dependents.port';
import { TEAM_DIRECTORY } from '@identity/application/ports/team-directory.port';
import { TEAM_JOIN_DATES } from '@identity/application/ports/team-join-dates.port';
import {
  USER_EMAIL_MAIL,
  type UserEmailMailPort,
} from '@identity/application/ports/user-email-mail.port';
import { USER_EMAIL_READER } from '@identity/application/ports/user-email-reader.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import { WORKSPACE_DEPENDENTS } from '@identity/application/ports/workspace-dependents.port';
import { WORKSPACE_DIRECTORY } from '@identity/application/ports/workspace-directory.port';
import {
  WORKSPACE_OUTBOUND_HOSTS,
  type WorkspaceOutboundHostsPort,
} from '@identity/application/ports/workspace-outbound-hosts.port';
import { WORKSPACE_OUTBOUND_SCOPE } from '@identity/application/ports/workspace-outbound-scope.port';
import {
  WORKSPACE_READER,
  type WorkspaceReaderPort,
} from '@identity/application/ports/workspace-reader.port';
import { WORKSPACE_TOKEN_IDENTITY } from '@identity/application/ports/workspace-token-identity.port';
import { GetWorkspaceQuery } from '@identity/application/queries/get-workspace.query';
import { GetWorkspaceHandler } from '@identity/application/queries/handlers/get-workspace.handler';
import { ImportTeamHandler } from '@identity/application/queries/handlers/import-team.handler';
import { ImportWorkspaceHandler } from '@identity/application/queries/handlers/import-workspace.handler';
import { ListConfigurationChangesHandler } from '@identity/application/queries/handlers/list-configuration-changes.handler';
import { ListMembersHandler } from '@identity/application/queries/handlers/list-members.handler';
import { ListOidcTrustsHandler } from '@identity/application/queries/handlers/list-oidc-trusts.handler';
import { ListTeamResourcesHandler } from '@identity/application/queries/handlers/list-team-resources.handler';
import { ListUserEmailsHandler } from '@identity/application/queries/handlers/list-user-emails.handler';
import { ListWorkspaceInvitesHandler } from '@identity/application/queries/handlers/list-workspace-invites.handler';
import { ListWorkspaceMemberSummariesHandler } from '@identity/application/queries/handlers/list-workspace-member-summaries.handler';
import { ListWorkspaceMembersHandler } from '@identity/application/queries/handlers/list-workspace-members.handler';
import { ListWorkspaceResourcesHandler } from '@identity/application/queries/handlers/list-workspace-resources.handler';
import { ListWorkspaceSummariesHandler } from '@identity/application/queries/handlers/list-workspace-summaries.handler';
import { ListWorkspacesHandler } from '@identity/application/queries/handlers/list-workspaces.handler';
import {
  ImportOidcTrustHandler,
  ListOidcTrustResourcesHandler,
  ReadOidcTrustHandler,
} from '@identity/application/queries/handlers/oidc-trust.handlers';
import { ReadAvatarHandler } from '@identity/application/queries/handlers/read-avatar.handler';
import { ReadInviteHandler } from '@identity/application/queries/handlers/read-invite.handler';
import { ReadTeamHandler } from '@identity/application/queries/handlers/read-team.handler';
import { ReadWorkspaceSummaryHandler } from '@identity/application/queries/handlers/read-workspace-summary.handler';
import { ReadWorkspaceHandler } from '@identity/application/queries/handlers/read-workspace.handler';
import { WatchedWorkspacesHandler } from '@identity/application/queries/handlers/watched-workspaces.handler';
import {
  ImportWorkspaceTokenHandler,
  ListWorkspaceTokenResourcesHandler,
  ReadWorkspaceTokenHandler,
} from '@identity/application/queries/handlers/workspace-token.handlers';
import { ImportTeamQuery } from '@identity/application/queries/import-team.query';
import { ImportWorkspaceQuery } from '@identity/application/queries/import-workspace.query';
import { ListConfigurationChangesQuery } from '@identity/application/queries/list-configuration-changes.query';
import { ListMembersQuery } from '@identity/application/queries/list-members.query';
import { ListOidcTrustsQuery } from '@identity/application/queries/list-oidc-trusts.query';
import { ListTeamResourcesQuery } from '@identity/application/queries/list-team-resources.query';
import { ListUserEmailsQuery } from '@identity/application/queries/list-user-emails.query';
import { ListWorkspaceInvitesQuery } from '@identity/application/queries/list-workspace-invites.query';
import { ListWorkspaceMemberSummariesQuery } from '@identity/application/queries/list-workspace-member-summaries.query';
import { ListWorkspaceMembersQuery } from '@identity/application/queries/list-workspace-members.query';
import { ListWorkspaceResourcesQuery } from '@identity/application/queries/list-workspace-resources.query';
import { ListWorkspaceSummariesQuery } from '@identity/application/queries/list-workspace-summaries.query';
import { ListWorkspacesQuery } from '@identity/application/queries/list-workspaces.query';
import {
  ImportOidcTrustQuery,
  ListOidcTrustResourcesQuery,
  ReadOidcTrustQuery,
} from '@identity/application/queries/oidc-trust.queries';
import { ReadAvatarQuery } from '@identity/application/queries/read-avatar.query';
import { ReadInviteQuery } from '@identity/application/queries/read-invite.query';
import { ReadTeamQuery } from '@identity/application/queries/read-team.query';
import { ReadWorkspaceSummaryQuery } from '@identity/application/queries/read-workspace-summary.query';
import { ReadWorkspaceQuery } from '@identity/application/queries/read-workspace.query';
import { WatchedWorkspacesQuery } from '@identity/application/queries/watched-workspaces.query';
import {
  ImportWorkspaceTokenQuery,
  ListWorkspaceTokenResourcesQuery,
  ReadWorkspaceTokenQuery,
} from '@identity/application/queries/workspace-token.queries';
import { AvatarOwners } from '@identity/application/services/avatar-owners.service';
import { AvatarRemoval } from '@identity/application/services/avatar-removal.service';
import { DependentsRegistry } from '@identity/application/services/dependents-registry.service';
import { FirstTeam } from '@identity/application/services/first-team.service';
import { InviteMemberships } from '@identity/application/services/invite-memberships.service';
import { InviteSending } from '@identity/application/services/invite-sending.service';
import { IssuedTokens } from '@identity/application/services/issued-tokens.service';
import { MemberNotices } from '@identity/application/services/member-notices.service';
import { OidcTrustConfiguration } from '@identity/application/services/oidc-trust-configuration.service';
import { TeamAdministration } from '@identity/application/services/team-administration.service';
import { TeamDirectory } from '@identity/application/services/team-directory.service';
import { TokenAuthenticator } from '@identity/application/services/token-authenticator.service';
import { VerificationSending } from '@identity/application/services/verification-sending.service';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { WorkspaceAdministration } from '@identity/application/services/workspace-administration.service';
import { WorkspaceInviteRemoval } from '@identity/application/services/workspace-invite-removal.service';
import { WorkspaceInviting } from '@identity/application/services/workspace-inviting.service';
import { WorkspaceReader } from '@identity/application/services/workspace-reader.service';
import { WorkspaceSetup } from '@identity/application/services/workspace-setup.service';
import { IdentityDefinitions } from '@identity/infrastructure/definitions/identity-definitions';
import { IDENTITY_PAYLOAD_TYPES } from '@identity/infrastructure/events/identity-payload-types';
import { InviteByMail } from '@identity/infrastructure/mail/invite.mail';
import { LogMailTransport } from '@identity/infrastructure/mail/log.transport';
import type { MailTransport } from '@identity/infrastructure/mail/mail.transport';
import { MemberByMail } from '@identity/infrastructure/mail/member.mail';
import { SmtpMail } from '@identity/infrastructure/mail/smtp.transport';
import { UserEmailVerificationByMail } from '@identity/infrastructure/mail/user-email.mail';
import { CachedWorkspaceOutboundHosts } from '@identity/infrastructure/outbound/cached-workspace-outbound-hosts';
import { WorkspaceOutboundScope } from '@identity/infrastructure/outbound/workspace-outbound-scope';
import { DrizzleConfigurationAudit } from '@identity/infrastructure/persistence/drizzle/configuration-audit';
import { DrizzleVerificationSends } from '@identity/infrastructure/persistence/drizzle/ledgers/verification-send.ledger';
import { DrizzleOidcTrustUsage } from '@identity/infrastructure/persistence/drizzle/oidc-trust-usage';
import { DrizzleConfigurationAsCode } from '@identity/infrastructure/persistence/drizzle/readers/configuration-as-code.reader';
import { DrizzleEmailOwners } from '@identity/infrastructure/persistence/drizzle/readers/email-owners.reader';
import { DrizzleIdentityResources } from '@identity/infrastructure/persistence/drizzle/readers/identity-resources.reader';
import { DrizzleInviteReader } from '@identity/infrastructure/persistence/drizzle/readers/invite.reader';
import { DrizzleMemberDirectory } from '@identity/infrastructure/persistence/drizzle/readers/member-directory.reader';
import { DrizzleMemberReader } from '@identity/infrastructure/persistence/drizzle/readers/member.reader';
import { DrizzleOidcTrustReader } from '@identity/infrastructure/persistence/drizzle/readers/oidc-trust.reader';
import { DrizzlePersonReader } from '@identity/infrastructure/persistence/drizzle/readers/person.reader';
import { DrizzleSuspendedMembers } from '@identity/infrastructure/persistence/drizzle/readers/suspended-members.reader';
import { DrizzleTeamJoinDatesReader } from '@identity/infrastructure/persistence/drizzle/readers/team-join-dates.reader';
import { DrizzleUserEmailReader } from '@identity/infrastructure/persistence/drizzle/readers/user-email.reader';
import { DrizzleWorkspaceDirectory } from '@identity/infrastructure/persistence/drizzle/readers/workspace-directory.reader';
import { DrizzleWorkspaceRecords } from '@identity/infrastructure/persistence/drizzle/readers/workspace-records.reader';
import { DrizzleWorkspaceRoles } from '@identity/infrastructure/persistence/drizzle/readers/workspace-roles.reader';
import { DrizzleAvatarRepository } from '@identity/infrastructure/persistence/drizzle/repositories/avatar.repository';
import { DrizzleOidcTrustRepository } from '@identity/infrastructure/persistence/drizzle/repositories/oidc-trust.repository';
import { DrizzleTeamRepository } from '@identity/infrastructure/persistence/drizzle/repositories/team.repository';
import { DrizzleUserEmailRepository } from '@identity/infrastructure/persistence/drizzle/repositories/user-email.repository';
import { DrizzleWorkspaceInviteRepository } from '@identity/infrastructure/persistence/drizzle/repositories/workspace-invite.repository';
import { DrizzleWorkspaceTokenRepository } from '@identity/infrastructure/persistence/drizzle/repositories/workspace-token.repository';
import { DrizzleWorkspaceRepository } from '@identity/infrastructure/persistence/drizzle/repositories/workspace.repository';
import { DrizzleSignupSurveys } from '@identity/infrastructure/persistence/drizzle/signup-surveys';
import { S3AvatarImages } from '@identity/infrastructure/storage/s3-avatar-images';
import { identityProjections } from '@identity/presentation/events/identity.projections';
import { identitySubscribers } from '@identity/presentation/events/identity.subscribers';
import { IDENTITY_API_CONVENTIONS } from '@identity/presentation/http/api-conventions';
import {
  TeamAvatarController,
  WorkspaceAvatarController,
} from '@identity/presentation/http/controllers/avatar.controller';
import { ConfigurationChangeController } from '@identity/presentation/http/controllers/configuration-change.controller';
import {
  InviteController,
  WorkspaceInviteController,
} from '@identity/presentation/http/controllers/invite.controller';
import { LiveController } from '@identity/presentation/http/controllers/live.controller';
import { OidcTrustResourceController } from '@identity/presentation/http/controllers/oidc-trust-resource.controller';
import { OidcTrustController } from '@identity/presentation/http/controllers/oidc-trust.controller';
import { TeamResourceController } from '@identity/presentation/http/controllers/team-resource.controller';
import { TeamController } from '@identity/presentation/http/controllers/team.controller';
import { UserEmailController } from '@identity/presentation/http/controllers/user-email.controller';
import { WorkloadTokenExchangeController } from '@identity/presentation/http/controllers/workload-token-exchange.controller';
import { WorkspaceMemberSummaryController } from '@identity/presentation/http/controllers/workspace-member-summary.controller';
import { WorkspaceResourceController } from '@identity/presentation/http/controllers/workspace-resource.controller';
import { WorkspaceSummaryController } from '@identity/presentation/http/controllers/workspace-summary.controller';
import { WorkspaceTokenResourceController } from '@identity/presentation/http/controllers/workspace-token-resource.controller';
import { WorkspaceController } from '@identity/presentation/http/controllers/workspace.controller';
import { FORBIDDEN_TEXTS } from '@identity/presentation/http/forbidden-texts';
import { AuthenticatedGuard } from '@identity/presentation/http/guards/authenticated.guard';
import { IDENTITY_CHANGE_NOTICES } from '@identity/presentation/live/identity.change-notices';
import { ExpiredTokensWorker } from '@identity/presentation/workers/expired-tokens.worker';
import type { Provider, Type } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { ApiConventions } from '@platform/http/api-conventions';
import { ForbiddenActs } from '@platform/http/resources/forbidden-acts';
import { ChangeNotices } from '@platform/live/change-notices';
import { s3ClientsOf } from '@platform/storage/s3-clients';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { ID_GENERATOR } from '@shared-kernel/application/ports/id-generator.port';
import { IDEMPOTENT_CREATES } from '@shared-kernel/application/ports/idempotent-creates.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  TOKEN_ISSUER,
  type TokenIssuer,
} from '@shared-kernel/application/ports/token-issuer.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { WORKLOAD_TOKENS } from '@shared-kernel/application/ports/workload-tokens.port';
import {
  ENTRIES_APART,
  type EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const IDENTITY_EVENTS = Symbol('IDENTITY_EVENTS');

const IDENTITY_API_DOCUMENTATION = Symbol('IDENTITY_API_DOCUMENTATION');

const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

export const IDENTITY_CONTROLLERS: readonly Type[] = [
  WorkspaceSummaryController,
  WorkspaceMemberSummaryController,
  WorkspaceAvatarController,
  TeamAvatarController,
  WorkspaceResourceController,
  TeamResourceController,
  WorkspaceTokenResourceController,
  OidcTrustResourceController,
  WorkloadTokenExchangeController,
  WorkspaceController,
  ConfigurationChangeController,
  OidcTrustController,
  TeamController,
  WorkspaceInviteController,
  InviteController,
  UserEmailController,
  LiveController,
];

const adapters: Provider[] = [
  DrizzleWorkspaceRepository,
  DrizzleAvatarRepository,
  DrizzleTeamRepository,
  DrizzleWorkspaceInviteRepository,
  DrizzleUserEmailRepository,
  DrizzleVerificationSends,
  DrizzleWorkspaceTokenRepository,
  DrizzleOidcTrustRepository,
  DrizzleWorkspaceRoles,
  DrizzleWorkspaceRecords,
  {
    provide: WORKSPACE_READER,
    inject: [
      DrizzleWorkspaceRecords,
      DrizzleWorkspaceRepository,
      DrizzleTeamRepository,
    ],
    useFactory: (
      records: DrizzleWorkspaceRecords,
      workspaces: DrizzleWorkspaceRepository,
      teams: DrizzleTeamRepository,
    ) => new WorkspaceReader(records, workspaces, teams),
  },
  {
    provide: WORKSPACE_OUTBOUND_HOSTS,
    inject: [WORKSPACE_READER],
    useFactory: (workspaces: WorkspaceReaderPort) =>
      new CachedWorkspaceOutboundHosts(workspaces),
  },
  {
    provide: WORKSPACE_OUTBOUND_SCOPE,
    inject: [WORKSPACE_OUTBOUND_HOSTS],
    useFactory: (hosts: WorkspaceOutboundHostsPort) =>
      new WorkspaceOutboundScope(hosts),
  },
  { provide: PERSON_READER, useClass: DrizzlePersonReader },
  { provide: MEMBER_READER, useClass: DrizzleMemberReader },
  { provide: TEAM_JOIN_DATES, useClass: DrizzleTeamJoinDatesReader },
  { provide: WORKSPACE_DIRECTORY, useClass: DrizzleWorkspaceDirectory },
  { provide: OIDC_TRUST_READER, useClass: DrizzleOidcTrustReader },
  { provide: MEMBER_DIRECTORY, useClass: DrizzleMemberDirectory },
  { provide: MEMBER_LOOKUP, useExisting: MEMBER_DIRECTORY },
  { provide: SUSPENDED_MEMBERS, useClass: DrizzleSuspendedMembers },
  { provide: INVITE_READER, useClass: DrizzleInviteReader },
  { provide: USER_EMAIL_READER, useClass: DrizzleUserEmailReader },
  { provide: EMAIL_OWNERS, useClass: DrizzleEmailOwners },
  { provide: IDENTITY_DEFINITIONS, useClass: IdentityDefinitions },
  {
    provide: TEAM_DEPENDENTS,
    useFactory: () => new DependentsRegistry<TeamId>(),
  },
  {
    provide: WORKSPACE_DEPENDENTS,
    useFactory: () => new DependentsRegistry<WorkspaceId>(),
  },
  { provide: IDENTITY_RESOURCES, useClass: DrizzleIdentityResources },
  { provide: CONFIGURATION_AUDIT, useClass: DrizzleConfigurationAudit },
  { provide: CONFIGURATION_AS_CODE, useClass: DrizzleConfigurationAsCode },
  { provide: OIDC_TRUST_USAGE, useClass: DrizzleOidcTrustUsage },
  { provide: SIGNUP_SURVEYS, useClass: DrizzleSignupSurveys },
  {
    provide: AVATAR_IMAGES,
    inject: [ENV],
    useFactory: (env: Env) => new S3AvatarImages(s3ClientsOf(env)),
  },
  { provide: CONTENT_HASH, useClass: Sha256ContentHash },
  {
    provide: AvatarOwners,
    inject: [WORKSPACE_ACCESS],
    useFactory: (access: WorkspaceAccessPort) => new AvatarOwners(access),
  },
  {
    provide: MAIL_TRANSPORT,
    inject: [ENV, LOGGER],
    useFactory: (env: Env, logger: LoggerPort): MailTransport =>
      SmtpMail.configured(env) ?? new LogMailTransport(logger),
  },
  {
    provide: INVITE_MAIL,
    inject: [MAIL_TRANSPORT, ENV],
    useFactory: (transport: MailTransport, env: Env) =>
      new InviteByMail(transport, env),
  },
  {
    provide: MEMBER_MAIL,
    inject: [MAIL_TRANSPORT, ENV],
    useFactory: (transport: MailTransport, env: Env) =>
      new MemberByMail(transport, env),
  },
  {
    provide: USER_EMAIL_MAIL,
    inject: [MAIL_TRANSPORT, ENV],
    useFactory: (transport: MailTransport, env: Env) =>
      new UserEmailVerificationByMail(transport, env),
  },
];

const services: Provider[] = [
  {
    provide: TeamAdministration,
    inject: [DrizzleTeamRepository, DrizzleWorkspaceRepository],
    useFactory: (
      teams: DrizzleTeamRepository,
      workspaces: DrizzleWorkspaceRepository,
    ) => new TeamAdministration(teams, workspaces),
  },
  {
    provide: WorkspaceAdministration,
    inject: [DrizzleWorkspaceRepository],
    useFactory: (workspaces: DrizzleWorkspaceRepository) =>
      new WorkspaceAdministration(workspaces),
  },
  {
    provide: WorkspaceInviting,
    inject: [WorkspaceAdministration, InviteToWorkspaceHandler],
    useFactory: (
      administration: WorkspaceAdministration,
      inviteToWorkspace: InviteToWorkspaceHandler,
    ) => new WorkspaceInviting(administration, inviteToWorkspace),
  },
  {
    provide: InviteSending,
    inject: [PERSON_READER, INVITE_MAIL, LOGGER],
    useFactory: (
      people: PersonReaderPort,
      mail: InviteMailPort,
      logger: LoggerPort,
    ) => new InviteSending(people, mail, logger),
  },
  {
    provide: VerificationSending,
    inject: [USER_EMAIL_MAIL, LOGGER],
    useFactory: (mail: UserEmailMailPort, logger: LoggerPort) =>
      new VerificationSending(mail, logger),
  },
  {
    provide: IssuedTokens,
    inject: [
      DrizzleWorkspaceTokenRepository,
      CLOCK,
      TRANSACTION,
      ENTRIES_APART,
    ],
    useFactory: (
      tokens: DrizzleWorkspaceTokenRepository,
      clock: ClockPort,
      transaction: TransactionPort,
      apart: EntriesApartOf,
    ) => new IssuedTokens(tokens, clock, transaction, apart),
  },
  {
    provide: ExpiredTokensWorker,
    inject: [IssuedTokens, LOGGER],
    useFactory: (issuedTokens: IssuedTokens, logger: LoggerPort) =>
      new ExpiredTokensWorker(issuedTokens, logger),
  },
];

const handlers: Provider[] = [
  ...bindQueryHandler(WatchedWorkspacesQuery, WatchedWorkspacesHandler, [
    WORKSPACE_READER,
    WORKSPACE_ACCESS,
  ]),
  ...bindQueryHandler(ListWorkspacesQuery, ListWorkspacesHandler, [
    WORKSPACE_READER,
  ]),
  ...bindQueryHandler(ReadAvatarQuery, ReadAvatarHandler, [
    AvatarOwners,
    DrizzleAvatarRepository,
    AVATAR_IMAGES,
  ]),
  ...bindCommandHandler(SetAvatarCommand, SetAvatarHandler, [
    AvatarOwners,
    DrizzleAvatarRepository,
    AVATAR_IMAGES,
    CONTENT_HASH,
    ID_GENERATOR,
    TRANSACTION,
  ]),
  ...bindCommandHandler(RemoveAvatarCommand, RemoveAvatarHandler, [
    AvatarOwners,
    DrizzleAvatarRepository,
    TRANSACTION,
  ]),
  ...bindQueryHandler(GetWorkspaceQuery, GetWorkspaceHandler, [
    WORKSPACE_READER,
  ]),
  ...bindQueryHandler(ListMembersQuery, ListMembersHandler, [
    DrizzleTeamRepository,
    DrizzleWorkspaceRepository,
    MEMBER_READER,
  ]),
  ...bindQueryHandler(ListWorkspaceMembersQuery, ListWorkspaceMembersHandler, [
    DrizzleWorkspaceRepository,
    MEMBER_READER,
  ]),
  ...bindQueryHandler(
    ListWorkspaceSummariesQuery,
    ListWorkspaceSummariesHandler,
    [WORKSPACE_DIRECTORY],
  ),
  ...bindQueryHandler(ReadWorkspaceSummaryQuery, ReadWorkspaceSummaryHandler, [
    WORKSPACE_DIRECTORY,
  ]),
  ...bindQueryHandler(
    ListWorkspaceMemberSummariesQuery,
    ListWorkspaceMemberSummariesHandler,
    [WORKSPACE_READER, MEMBER_READER],
  ),
  ...bindQueryHandler(ListWorkspaceInvitesQuery, ListWorkspaceInvitesHandler, [
    WorkspaceAdministration,
    INVITE_READER,
    CLOCK,
  ]),
  ...bindQueryHandler(ReadInviteQuery, ReadInviteHandler, [
    INVITE_READER,
    TOKEN_ISSUER,
    CLOCK,
  ]),
  ...bindCommandHandler(
    CreateWorkspaceWithTeamCommand,
    CreateWorkspaceWithTeamHandler,
    [DrizzleWorkspaceRepository, ID_GENERATOR, TRANSACTION],
  ),
  ...bindCommandHandler(CreateWorkspaceCommand, CreateWorkspaceHandler, [
    IDENTITY_DEFINITIONS,
    DrizzleWorkspaceRepository,
    IDEMPOTENT_CREATES,
    ID_GENERATOR,
    TRANSACTION,
  ]),
  ...bindCommandHandler(UpdateWorkspaceCommand, UpdateWorkspaceHandler, [
    IDENTITY_DEFINITIONS,
    DrizzleWorkspaceRepository,
    TRANSACTION,
    WORKSPACE_OUTBOUND_HOSTS,
  ]),
  ...bindCommandHandler(DeleteWorkspaceCommand, DeleteWorkspaceHandler, [
    DrizzleWorkspaceRepository,
    DrizzleTeamRepository,
    DrizzleWorkspaceTokenRepository,
    DrizzleOidcTrustRepository,
    WORKSPACE_DEPENDENTS,
    TRANSACTION,
  ]),
  ...bindQueryHandler(ReadWorkspaceQuery, ReadWorkspaceHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(ImportWorkspaceQuery, ImportWorkspaceHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(
    ListWorkspaceResourcesQuery,
    ListWorkspaceResourcesHandler,
    [WORKSPACE_ACCESS, IDENTITY_RESOURCES],
  ),
  ...bindCommandHandler(CreateTeamCommand, CreateTeamHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_DEFINITIONS,
    DrizzleTeamRepository,
    IDEMPOTENT_CREATES,
    ID_GENERATOR,
    TRANSACTION,
  ]),
  ...bindCommandHandler(UpdateTeamCommand, UpdateTeamHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_DEFINITIONS,
    DrizzleTeamRepository,
    TRANSACTION,
  ]),
  ...bindCommandHandler(DeleteTeamCommand, DeleteTeamHandler, [
    WORKSPACE_ACCESS,
    DrizzleTeamRepository,
    TEAM_DEPENDENTS,
    TRANSACTION,
  ]),
  ...bindQueryHandler(ReadTeamQuery, ReadTeamHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(ImportTeamQuery, ImportTeamHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(ListTeamResourcesQuery, ListTeamResourcesHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindCommandHandler(
    CreateWorkspaceTokenCommand,
    CreateWorkspaceTokenHandler,
    [
      WORKSPACE_ACCESS,
      IDENTITY_DEFINITIONS,
      DrizzleWorkspaceTokenRepository,
      IDEMPOTENT_CREATES,
      ID_GENERATOR,
      TOKEN_ISSUER,
      CLOCK,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(
    UpdateWorkspaceTokenCommand,
    UpdateWorkspaceTokenHandler,
    [
      WORKSPACE_ACCESS,
      IDENTITY_DEFINITIONS,
      DrizzleWorkspaceTokenRepository,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(
    DeleteWorkspaceTokenCommand,
    DeleteWorkspaceTokenHandler,
    [WORKSPACE_ACCESS, DrizzleWorkspaceTokenRepository, TRANSACTION],
  ),
  ...bindQueryHandler(ReadWorkspaceTokenQuery, ReadWorkspaceTokenHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(ImportWorkspaceTokenQuery, ImportWorkspaceTokenHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(
    ListWorkspaceTokenResourcesQuery,
    ListWorkspaceTokenResourcesHandler,
    [WORKSPACE_ACCESS, IDENTITY_RESOURCES],
  ),
  ...bindCommandHandler(CreateOidcTrustCommand, CreateOidcTrustHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_DEFINITIONS,
    DrizzleOidcTrustRepository,
    IDEMPOTENT_CREATES,
    ID_GENERATOR,
    CLOCK,
    TRANSACTION,
  ]),
  ...bindCommandHandler(UpdateOidcTrustCommand, UpdateOidcTrustHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_DEFINITIONS,
    DrizzleOidcTrustRepository,
    TRANSACTION,
  ]),
  ...bindCommandHandler(DeleteOidcTrustCommand, DeleteOidcTrustHandler, [
    WORKSPACE_ACCESS,
    DrizzleOidcTrustRepository,
    TRANSACTION,
  ]),
  ...bindQueryHandler(ReadOidcTrustQuery, ReadOidcTrustHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(ImportOidcTrustQuery, ImportOidcTrustHandler, [
    WORKSPACE_ACCESS,
    IDENTITY_RESOURCES,
  ]),
  ...bindQueryHandler(
    ListOidcTrustResourcesQuery,
    ListOidcTrustResourcesHandler,
    [WORKSPACE_ACCESS, IDENTITY_RESOURCES],
  ),
  ...bindCommandHandler(
    ExchangeWorkloadTokenCommand,
    ExchangeWorkloadTokenHandler,
    [
      DrizzleOidcTrustRepository,
      DrizzleWorkspaceTokenRepository,
      WORKLOAD_TOKENS,
      WORKSPACE_OUTBOUND_SCOPE,
      ID_GENERATOR,
      TOKEN_ISSUER,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
  ),
  ...bindQueryHandler(
    ListConfigurationChangesQuery,
    ListConfigurationChangesHandler,
    [DrizzleWorkspaceRepository, CONFIGURATION_AUDIT],
  ),
  ...bindQueryHandler(ListOidcTrustsQuery, ListOidcTrustsHandler, [
    DrizzleWorkspaceRepository,
    OIDC_TRUST_READER,
  ]),
  ...bindCommandHandler(InviteToWorkspaceCommand, InviteToWorkspaceHandler, [
    WorkspaceAdministration,
    DrizzleWorkspaceInviteRepository,
    DrizzleTeamRepository,
    MEMBER_LOOKUP,
    InviteSending,
    TOKEN_ISSUER,
    ID_GENERATOR,
    CLOCK,
  ]),
  ...bindCommandHandler(ResendInviteCommand, ResendInviteHandler, [
    WorkspaceAdministration,
    DrizzleWorkspaceInviteRepository,
    DrizzleTeamRepository,
    InviteSending,
    TOKEN_ISSUER,
    CLOCK,
  ]),
  ...bindCommandHandler(RevokeInviteCommand, RevokeInviteHandler, [
    WorkspaceAdministration,
    DrizzleWorkspaceInviteRepository,
    CLOCK,
  ]),
  ...bindCommandHandler(AddTeamMemberCommand, AddTeamMemberHandler, [
    TeamAdministration,
    DrizzleTeamRepository,
  ]),
  ...bindCommandHandler(ChangeMemberRoleCommand, ChangeMemberRoleHandler, [
    DrizzleWorkspaceRepository,
  ]),
  ...bindCommandHandler(SuspendMemberCommand, SuspendMemberHandler, [
    DrizzleWorkspaceRepository,
    CLOCK,
    LOGGER,
  ]),
  ...bindCommandHandler(UnsuspendMemberCommand, UnsuspendMemberHandler, [
    DrizzleWorkspaceRepository,
    CLOCK,
    LOGGER,
  ]),
  ...bindCommandHandler(LeaveWorkspaceCommand, LeaveWorkspaceHandler, [
    DrizzleWorkspaceRepository,
    CLOCK,
    LOGGER,
  ]),
  ...bindCommandHandler(AcceptInviteCommand, AcceptInviteHandler, [
    DrizzleWorkspaceInviteRepository,
    DrizzleWorkspaceRepository,
    TOKEN_ISSUER,
    CLOCK,
  ]),
  ...bindQueryHandler(ListUserEmailsQuery, ListUserEmailsHandler, [
    USER_EMAIL_READER,
    CLOCK,
  ]),
  ...bindCommandHandler(AddUserEmailCommand, AddUserEmailHandler, [
    DrizzleUserEmailRepository,
    DrizzleVerificationSends,
    VerificationSending,
    TOKEN_ISSUER,
    ID_GENERATOR,
    CLOCK,
    TRANSACTION,
  ]),
  ...bindCommandHandler(
    ResendUserEmailVerificationCommand,
    ResendUserEmailVerificationHandler,
    [
      DrizzleUserEmailRepository,
      DrizzleVerificationSends,
      VerificationSending,
      TOKEN_ISSUER,
      CLOCK,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(VerifyUserEmailCommand, VerifyUserEmailHandler, [
    DrizzleUserEmailRepository,
    EMAIL_OWNERS,
    TOKEN_ISSUER,
    CLOCK,
  ]),
  ...bindCommandHandler(RemoveUserEmailCommand, RemoveUserEmailHandler, [
    DrizzleUserEmailRepository,
  ]),
];

const published: Provider[] = [
  {
    provide: IDENTITY_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      ChangeNotices,
      EventSubscribers,
      EventProjections,
      DrizzleWorkspaceRepository,
      DrizzleTeamRepository,
      CONFIGURATION_AUDIT,
      OIDC_TRUST_USAGE,
      SIGNUP_SURVEYS,
      IssuedTokens,
      PERSON_READER,
      DrizzleWorkspaceInviteRepository,
      DrizzleAvatarRepository,
      AVATAR_IMAGES,
      MEMBER_LOOKUP,
      MEMBER_MAIL,
      LOGGER,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      changeNotices: ChangeNotices,
      subscribers: EventSubscribers,
      projections: EventProjections,
      workspaces: DrizzleWorkspaceRepository,
      teams: DrizzleTeamRepository,
      audit: ConfigurationAuditPort,
      usage: OidcTrustUsagePort,
      surveys: SignupSurveysPort,
      issuedTokens: IssuedTokens,
      people: PersonReaderPort,
      invites: DrizzleWorkspaceInviteRepository,
      avatars: DrizzleAvatarRepository,
      avatarImages: AvatarImagesPort,
      directory: MemberLookupPort,
      memberMail: MemberMailPort,
      logger: LoggerPort,
    ) => {
      types.register('identity', IDENTITY_PAYLOAD_TYPES);
      mappers.register(IDENTITY_EVENT_MAPPERS);
      mappers.registerMatching(IDENTITY_EVENT_MATCHERS);
      changeNotices.register(IDENTITY_CHANGE_NOTICES);
      projections.register(identityProjections(audit, usage, surveys));
      subscribers.register(
        identitySubscribers(
          new InviteMemberships(workspaces, teams, people),
          new FirstTeam(teams),
          issuedTokens,
          new WorkspaceInviteRemoval(invites),
          new WorkspaceSetup(workspaces),
          new AvatarRemoval(avatars, avatarImages),
          new MemberNotices(workspaces, directory, people, memberMail, logger),
        ),
      );
      return true;
    },
  },
  {
    provide: WORKSPACE_ACCESS,
    inject: [
      DrizzleWorkspaceRoles,
      DrizzleWorkspaceRepository,
      DrizzleTeamRepository,
    ],
    useFactory: (
      roles: DrizzleWorkspaceRoles,
      workspaces: DrizzleWorkspaceRepository,
      teams: DrizzleTeamRepository,
    ) => new WorkspaceAccess(roles, workspaces, teams),
  },
  {
    provide: WORKSPACE_TOKEN_IDENTITY,
    inject: [
      DrizzleWorkspaceTokenRepository,
      DrizzleOidcTrustRepository,
      TOKEN_ISSUER,
      CLOCK,
    ],
    useFactory: (
      tokens: DrizzleWorkspaceTokenRepository,
      trusts: DrizzleOidcTrustRepository,
      issuer: TokenIssuer,
      clock: ClockPort,
    ) => new TokenAuthenticator(tokens, trusts, issuer, clock),
  },
  {
    provide: OIDC_TRUST_CONFIGURATION,
    inject: [IDENTITY_RESOURCES],
    useFactory: (resources: IdentityResourcesPort) =>
      new OidcTrustConfiguration(resources),
  },
  {
    provide: TEAM_DIRECTORY,
    inject: [DrizzleTeamRepository],
    useFactory: (teams: DrizzleTeamRepository) => new TeamDirectory(teams),
  },
];

export const IDENTITY_PROVIDERS: readonly Provider[] = [
  {
    provide: IDENTITY_API_DOCUMENTATION,
    inject: [ApiConventions, ForbiddenActs],
    useFactory: (conventions: ApiConventions, forbidden: ForbiddenActs) => {
      conventions.register(IDENTITY_API_CONVENTIONS);
      forbidden.register(FORBIDDEN_TEXTS);
      return true;
    },
  },
  { provide: APP_GUARD, useClass: AuthenticatedGuard },

  ...adapters,
  ...services,
  ...handlers,
  ...published,
];
