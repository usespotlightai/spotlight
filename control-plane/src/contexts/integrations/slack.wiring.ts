import { AGENTS, type AgentsPort } from '@agents/application/ports/agents.port';
import {
  TEAM_DIRECTORY,
  type TeamDirectoryPort,
} from '@identity/application/ports/team-directory.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import { WORKSPACE_READER } from '@identity/application/ports/workspace-reader.port';
import { BeginSlackAppInstallCommand } from '@integrations/application/commands/begin-slack-app-install.command';
import { BeginSlackConnectionCommand } from '@integrations/application/commands/begin-slack-connection.command';
import { DisconnectSlackCommand } from '@integrations/application/commands/disconnect-slack.command';
import { FinishSlackSignInCommand } from '@integrations/application/commands/finish-slack-sign-in.command';
import { BeginSlackAppInstallHandler } from '@integrations/application/commands/handlers/begin-slack-app-install.handler';
import { BeginSlackConnectionHandler } from '@integrations/application/commands/handlers/begin-slack-connection.handler';
import { DisconnectSlackHandler } from '@integrations/application/commands/handlers/disconnect-slack.handler';
import { FinishSlackSignInHandler } from '@integrations/application/commands/handlers/finish-slack-sign-in.handler';
import {
  INBOX_LINKS,
  type InboxLinksPort,
} from '@integrations/application/ports/inbox-links.port';
import {
  OAUTH2_NONCES,
  type OAuth2NoncesPort,
} from '@integrations/application/ports/oauth2-nonces.port';
import {
  SLACK_PLATFORM,
  type SlackPlatformPort,
} from '@integrations/application/ports/slack-platform.port';
import { SLACK_SIGN_IN } from '@integrations/application/ports/slack-sign-in.port';
import { ReadSlackConnectionHandler } from '@integrations/application/queries/handlers/read-slack-connection.handler';
import { ReadSlackConnectionQuery } from '@integrations/application/queries/read-slack-connection.query';
import { AgentSlackApps } from '@integrations/application/services/agent-slack-apps.service';
import { SaysOnce } from '@integrations/application/services/says-once.service';
import { SlackAdministration } from '@integrations/application/services/slack-administration.service';
import { SpeakAsAgent } from '@integrations/application/services/speak-as-agent.service';
import {
  AGENT_SLACK_APPS,
  type AgentSlackAppRepository,
} from '@integrations/domain/repositories/agent-slack-app.repository';
import {
  SLACK_CONNECTIONS,
  type SlackConnectionRepository,
} from '@integrations/domain/repositories/slack-connection.repository';
import { OutboundPolicy } from '@integrations/infrastructure/outbound/outbound-policy';
import { DrizzleAgentSlackApps } from '@integrations/infrastructure/persistence/drizzle/repositories/agent-slack-apps.repository';
import { DrizzleSlackConnections } from '@integrations/infrastructure/persistence/drizzle/repositories/slack-connections.repository';
import {
  SLACK_AGENT_PROVIDER,
  SlackAgentWebhookProvider,
} from '@integrations/infrastructure/slack/slack-agent.webhook-provider';
import { SlackApi } from '@integrations/infrastructure/slack/slack-api';
import { SlackSignIn } from '@integrations/infrastructure/slack/slack-sign-in';
import { SlackConnectionController } from '@integrations/presentation/http/controllers/slack-connection.controller';
import { SLACK_CALLBACK_ROUTE } from '@integrations/presentation/http/oauth2-callback-route';
import type { Provider, Type } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { API_PREFIX } from '@platform/http/routes';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  CREDENTIAL_ENCRYPTION,
  type CredentialEncryptionPort,
} from '@secrets/application/ports/credential-encryption.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import {
  EFFECT_SCOPE,
  type EffectScopePort,
} from '@shared-kernel/application/ports/effect-scope.port';
import {
  EFFECTS,
  type EffectsPort,
} from '@shared-kernel/application/ports/effects.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { TRANSACTION } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  HAPPENING_REACTIONS,
  type HappeningReactionsPort,
} from '@work/application/ports/happening-reactions.port';

export const SLACK_CONTROLLERS: readonly Type[] = [SlackConnectionController];

const apiOf = (env: Env): string => `${publicUrlOf(env)}/${API_PREFIX}`;

const callbackOf = (env: Env): string =>
  `${apiOf(env)}/${SLACK_CALLBACK_ROUTE}`;

const managerIn = ({
  SLACK_MANAGER_CLIENT_ID: id,
  SLACK_MANAGER_CLIENT_SECRET: secret,
}: Env) => (nonEmpty(id) && nonEmpty(secret) ? { id, secret } : null);

export const SLACK_PROVIDERS: readonly Provider[] = [
  {
    provide: SLACK_CONNECTIONS,
    inject: [DrizzleContext, DOMAIN_EVENT_DISPATCHER, CREDENTIAL_ENCRYPTION],
    useFactory: (
      context: DrizzleContext,
      events: DomainEventDispatcher,
      encryption: CredentialEncryptionPort,
    ) => new DrizzleSlackConnections(context, events, encryption),
  },

  {
    provide: AGENT_SLACK_APPS,
    inject: [DrizzleContext, CREDENTIAL_ENCRYPTION],
    useFactory: (
      context: DrizzleContext,
      encryption: CredentialEncryptionPort,
    ) => new DrizzleAgentSlackApps(context, encryption),
  },

  {
    provide: SLACK_PLATFORM,
    inject: [ENV, OutboundPolicy, CLOCK],
    useFactory: (env: Env, policy: OutboundPolicy, clock: ClockPort) =>
      new SlackApi(
        {
          events: `${apiOf(env)}/webhooks/${SLACK_AGENT_PROVIDER}`,
          callback: callbackOf(env),
          app: publicUrlOf(env),
        },
        policy.fetch,
        clock,
      ),
  },

  {
    provide: SLACK_SIGN_IN,
    inject: [ENV, OAUTH2_NONCES, CLOCK, OutboundPolicy],
    useFactory: (
      env: Env,
      nonces: OAuth2NoncesPort,
      clock: ClockPort,
      policy: OutboundPolicy,
    ) =>
      new SlackSignIn(
        managerIn(env),
        callbackOf(env),
        env.BETTER_AUTH_SECRET,
        nonces,
        clock,
        policy.fetch,
      ),
  },

  {
    provide: SlackAdministration,
    inject: [WORKSPACE_ACCESS],
    useFactory: (access: WorkspaceAccessPort) =>
      new SlackAdministration(access),
  },

  {
    provide: AgentSlackApps,
    inject: [
      SLACK_CONNECTIONS,
      AGENT_SLACK_APPS,
      AGENTS,
      TEAM_DIRECTORY,
      SLACK_PLATFORM,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      connections: SlackConnectionRepository,
      apps: AgentSlackAppRepository,
      agents: AgentsPort,
      teams: TeamDirectoryPort,
      slack: SlackPlatformPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new AgentSlackApps(
        connections,
        apps,
        agents,
        teams,
        slack,
        clock,
        logger,
      ),
  },

  {
    provide: SaysOnce,
    inject: [EFFECTS, EFFECT_SCOPE, LOGGER],
    useFactory: (
      effects: EffectsPort,
      scope: EffectScopePort,
      logger: LoggerPort,
    ) => new SaysOnce(effects, scope, logger),
  },

  {
    provide: SpeakAsAgent,
    inject: [AGENT_SLACK_APPS, SLACK_PLATFORM, INBOX_LINKS, SaysOnce, LOGGER],
    useFactory: (
      apps: AgentSlackAppRepository,
      slack: SlackPlatformPort,
      links: InboxLinksPort,
      once: SaysOnce,
      logger: LoggerPort,
    ) => new SpeakAsAgent(apps, slack, links, once, logger),
  },

  {
    provide: SlackAgentWebhookProvider,
    inject: [
      AGENT_SLACK_APPS,
      SLACK_PLATFORM,
      HAPPENING_REACTIONS,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      apps: AgentSlackAppRepository,
      slack: SlackPlatformPort,
      reactions: HappeningReactionsPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) => new SlackAgentWebhookProvider(apps, slack, reactions, clock, logger),
  },

  ...bindCommandHandler(
    BeginSlackConnectionCommand,
    BeginSlackConnectionHandler,
    [SlackAdministration, SLACK_SIGN_IN],
  ),

  ...bindCommandHandler(
    BeginSlackAppInstallCommand,
    BeginSlackAppInstallHandler,
    [SlackAdministration, AGENT_SLACK_APPS, AgentSlackApps, SLACK_SIGN_IN],
  ),

  ...bindCommandHandler(FinishSlackSignInCommand, FinishSlackSignInHandler, [
    SLACK_SIGN_IN,
    WORKSPACE_ACCESS,
    WORKSPACE_READER,
    SLACK_CONNECTIONS,
    AGENT_SLACK_APPS,
    TRANSACTION,
    CLOCK,
    LOGGER,
  ]),

  ...bindCommandHandler(DisconnectSlackCommand, DisconnectSlackHandler, [
    SlackAdministration,
    SLACK_CONNECTIONS,
    TRANSACTION,
    CLOCK,
  ]),

  ...bindQueryHandler(ReadSlackConnectionQuery, ReadSlackConnectionHandler, [
    WORKSPACE_ACCESS,
    SLACK_SIGN_IN,
    SLACK_CONNECTIONS,
    AGENT_SLACK_APPS,
  ]),
];
