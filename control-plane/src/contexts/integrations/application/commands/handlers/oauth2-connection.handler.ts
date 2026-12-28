import type {
  TeamWorkspaceMembership,
  WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import type { BeginOAuth2ConnectionCommand } from '@integrations/application/commands/begin-oauth2-connection.command';
import type { FinishOAuth2ConnectionCommand } from '@integrations/application/commands/finish-oauth2-connection.command';
import { ConnectionOfferChangedError } from '@integrations/application/errors/connection-offer-changed.error';
import { OAuth2ServerUnavailableError } from '@integrations/application/errors/oauth2-server-unavailable.error';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import type {
  OAuth2LinkingPort,
  OAuth2Refusal,
  OAuth2Start,
} from '@integrations/application/ports/oauth2-linking.port';
import type { Connecting } from '@integrations/application/services/connecting.service';
import type { OAuth2ClientResolution } from '@integrations/application/services/oauth2-client-resolution.service';
import { rereadingOnConflict } from '@integrations/application/services/rereading-on-conflict';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import type { IntegrationConnectionRepository } from '@integrations/domain/repositories/integration-connection.repository';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const mayConnect = (
  membership: TeamWorkspaceMembership | null,
  owner: ConnectionOwner,
  by: UserId,
): membership is TeamWorkspaceMembership =>
  membership !== null && owner.mayBeConnectedBy(by, membership.isAdmin);

const takesConnection = async (
  defined: DefinedIntegrationsPort,
  runtime: IntegrationRuntimePort,
  teamId: TeamId,
  integration: IntegrationKey,
  owner: ConnectionOwner,
): Promise<boolean> =>
  runtime
    .integrations(await defined.ofTeam(teamId))
    .find((each) => each.key.equals(integration))
    ?.takesConnectionFrom(owner) ?? false;

export class BeginOAuth2ConnectionHandler implements CommandHandlerPort<
  BeginOAuth2ConnectionCommand,
  OAuth2Start
> {
  constructor(
    private readonly connecting: Connecting,
    private readonly linking: OAuth2LinkingPort,
    private readonly clients: OAuth2ClientResolution,
    private readonly scope: WorkspaceOutboundScopePort,
  ) {}

  async execute(command: BeginOAuth2ConnectionCommand): Promise<OAuth2Start> {
    try {
      const { viewer, teamId, workspaceId, owner, integration } =
        await this.connecting.to(command);
      const { agreed } = command;

      if (!agreed) {
        throw new ConnectionOfferChangedError(integration.name);
      }

      return await this.scope.within(workspaceId, async () => {
        const unavailable = () =>
          new OAuth2ServerUnavailableError(
            integration.key.value,
            'no-endpoints',
          );
        const registration = await this.linking.registrationFor(
          teamId,
          integration.key,
        );

        if (!registration) {
          throw unavailable();
        }

        const client = await this.clients.clientFor(
          teamId,
          integration.key,
          registration,
        );
        const started = await this.linking.begin(
          {
            teamId,
            integration: integration.key,
            by: viewer,
            owner: owner.kind,
            returnTo: command.returnTo,
            agreed: TokenDestinations.of({
              origins: agreed.servers,
              tokenUrl: agreed.tokenUrl,
            }),
          },
          client,
          registration.authorize,
        );

        if (started === null) {
          throw unavailable();
        }

        if (started === 'offer-changed') {
          throw new ConnectionOfferChangedError(integration.name);
        }

        return started;
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}

export class FinishOAuth2ConnectionHandler implements CommandHandlerPort<
  FinishOAuth2ConnectionCommand,
  string | null
> {
  constructor(
    private readonly linking: OAuth2LinkingPort,
    private readonly connections: IntegrationConnectionRepository,
    private readonly access: WorkspaceAccessPort,
    private readonly defined: DefinedIntegrationsPort,
    private readonly runtime: IntegrationRuntimePort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    command: FinishOAuth2ConnectionCommand,
  ): Promise<string | null> {
    try {
      const authorized = await this.linking.authorized({
        state: command.state,
        code: command.code,
        nonce: command.nonce,
        viewerId:
          command.viewerId === null ? null : UserId.of(command.viewerId),
      });

      if ('refused' in authorized) {
        return this.notFinished({
          teamId: authorized.teamId?.value,
          integration: authorized.integration?.value,
          reason: authorized.refused,
        });
      }

      const { by, teamId, integration } = authorized;
      const owner = ConnectionOwner.ofKind(authorized.owner, by);
      const membership = await this.access.inWorkspaceOfTeam(teamId, by);
      const about = {
        teamId: teamId.value,
        integration: integration.value,
        owner: owner.kind,
      };

      if (!mayConnect(membership, owner, by)) {
        return this.notFinished({ ...about, reason: 'not-allowed' });
      }

      if (
        !(await takesConnection(
          this.defined,
          this.runtime,
          teamId,
          integration,
          owner,
        ))
      ) {
        return this.notFinished({ ...about, reason: 'takes-no-connection' });
      }

      // The code of the provider works only once, so a conflict must not cost the person these tokens.
      const saved = () =>
        this.transaction.inTransaction(async () => {
          const at = this.clock.now();
          const existing = await this.connections.of(
            teamId,
            integration,
            owner,
          );

          await this.connections.save(
            existing
              ? existing.reconnectedWith(
                  authorized.tokens,
                  authorized.client,
                  authorized.agreed,
                  at,
                )
              : IntegrationConnection.connectFrom({
                  workspaceId: membership.workspaceId,
                  teamId,
                  integration,
                  owner,
                  client: authorized.client,
                  tokens: authorized.tokens,
                  agreed: authorized.agreed,
                  at,
                }),
          );
        });

      await rereadingOnConflict(saved);

      return await this.linking.landingFor(
        teamId,
        integration,
        authorized.returnTo,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private notFinished(fields: {
    readonly reason: OAuth2Refusal | 'not-allowed' | 'takes-no-connection';
    readonly teamId?: string;
    readonly integration?: string;
    readonly owner?: string;
  }): null {
    this.logger.info(fields, 'Did not finish an OAuth2 connection');
    return null;
  }
}
