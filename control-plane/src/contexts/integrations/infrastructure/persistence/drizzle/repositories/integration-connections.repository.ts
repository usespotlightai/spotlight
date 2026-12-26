import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { IntegrationConnectionVersionConflictError } from '@integrations/domain/exceptions/integration-connection-version-conflict.error';
import type {
  ConnectionPlace,
  ExpiringConnection,
  IntegrationConnectionRepository,
  UndecidedConnection,
} from '@integrations/domain/repositories/integration-connection.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthScope } from '@integrations/domain/value-objects/oauth-scope.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { RefreshClaim } from '@integrations/domain/value-objects/refresh-claim.vo';
import { RefreshToken } from '@integrations/domain/value-objects/refresh-token.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { agreedIn } from '@integrations/infrastructure/persistence/drizzle/agreed-columns';
import { integrationConnection } from '@integrations/infrastructure/persistence/drizzle/schemas/integration.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
} from '@platform/persistence/drizzle/violations';
import { Credential } from '@secrets/application/contracts/credential.contract';
import type { CredentialEncryptionPort } from '@secrets/application/ports/credential-encryption.port';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, isNotNull, isNull, lt, type SQL } from 'drizzle-orm';

type Row = typeof integrationConnection.$inferSelect;

type TokenKind = 'access' | 'refresh';

const labelFor = (
  teamId: string,
  integration: string,
  owner: string,
  kind: TokenKind,
): string =>
  ['integration-connection', teamId, integration, owner, kind].join(':');

const collided = (error: unknown): boolean =>
  codeOf(error) === UNIQUE_VIOLATION;

const inPlace = (connection: ConnectionPlace & { readonly version: number }) =>
  and(
    eq(integrationConnection.teamId, connection.teamId.value),
    eq(integrationConnection.integration, connection.integration.value),
    eq(integrationConnection.owner, connection.owner.key),
    eq(integrationConnection.version, connection.version),
  );

// The version alone does not tell a connection from one that was removed and made again.
const asRead = (connection: IntegrationConnection) =>
  and(
    inPlace(connection),
    eq(integrationConnection.connectedAt, connection.connectedAtAsRead),
  );

@Injectable()
export class DrizzleIntegrationConnections implements IntegrationConnectionRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
    private readonly encryption: CredentialEncryptionPort,
  ) {}

  async of(
    teamId: TeamId,
    integration: IntegrationKey,
    owner: ConnectionOwner,
  ): Promise<IntegrationConnection | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(integrationConnection)
        .where(
          and(
            eq(integrationConnection.teamId, teamId.value),
            eq(integrationConnection.integration, integration.value),
            eq(integrationConnection.owner, owner.key),
          ),
        )
        .limit(1),
    );

    return found ? this.rehydrate(found) : null;
  }

  async save(connection: IntegrationConnection): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(connection);
      await this.events.dispatch(connection.pullEvents());
    });
  }

  async remove(connection: IntegrationConnection): Promise<void> {
    await this.context.inTransaction(async () => {
      const removed = await this.context.db
        .delete(integrationConnection)
        .where(asRead(connection))
        .returning({ integration: integrationConnection.integration });

      if (removed.length === 0) {
        throw new IntegrationConnectionVersionConflictError(
          connection.integration.value,
        );
      }

      await this.events.dispatch(connection.pullEvents());
    });
  }

  async expiringBefore(horizon: Date): Promise<readonly ExpiringConnection[]> {
    const rows = await this.context.db
      .select({
        workspaceId: integrationConnection.workspaceId,
        teamId: integrationConnection.teamId,
        integration: integrationConnection.integration,
        owner: integrationConnection.owner,
        expiresAt: integrationConnection.expiresAt,
      })
      .from(integrationConnection)
      .where(
        and(
          isNotNull(integrationConnection.refreshToken),
          isNull(integrationConnection.refreshFailedAt),
          lt(integrationConnection.expiresAt, horizon),
        ),
      );

    return rows.map((row) => ({
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      integration: IntegrationKey.rehydrate(row.integration),
      owner: ConnectionOwner.fromKey(row.owner),
      expiresAt: row.expiresAt,
    }));
  }

  async removeOfTeam(teamId: TeamId): Promise<void> {
    await this.removeEach(eq(integrationConnection.teamId, teamId.value));
  }

  undecided(): Promise<readonly UndecidedConnection[]> {
    return this.undecidedWhere();
  }

  undecidedOf(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<readonly UndecidedConnection[]> {
    return this.undecidedWhere(
      eq(integrationConnection.teamId, teamId.value),
      eq(integrationConnection.integration, integration.value),
    );
  }

  async agree(
    connection: UndecidedConnection,
    agreed: TokenDestinations,
  ): Promise<boolean> {
    const updated = await this.context.db
      .update(integrationConnection)
      .set({
        agreedOrigins: [...agreed.origins],
        agreedTokenUrl: agreed.tokenUrl,
        version: connection.version + 1,
      })
      .where(
        and(inPlace(connection), isNull(integrationConnection.agreedOrigins)),
      )
      .returning({ integration: integrationConnection.integration });

    return updated.length > 0;
  }

  private async undecidedWhere(
    ...conditions: readonly SQL[]
  ): Promise<readonly UndecidedConnection[]> {
    const rows = await this.context.db
      .select({
        teamId: integrationConnection.teamId,
        integration: integrationConnection.integration,
        owner: integrationConnection.owner,
        clientId: integrationConnection.clientId,
        version: integrationConnection.version,
      })
      .from(integrationConnection)
      .where(and(isNull(integrationConnection.agreedOrigins), ...conditions));

    return rows.map((row) => ({
      teamId: TeamId.of(row.teamId),
      integration: IntegrationKey.rehydrate(row.integration),
      owner: ConnectionOwner.fromKey(row.owner),
      client: OAuth2ClientId.rehydrate(row.clientId),
      version: row.version,
    }));
  }

  async removeOfPerson(
    workspaceId: WorkspaceId,
    person: UserId,
  ): Promise<void> {
    await this.removeEach(
      and(
        eq(integrationConnection.workspaceId, workspaceId.value),
        eq(integrationConnection.owner, ConnectionOwner.person(person).key),
      ),
    );
  }

  // Never reads the tokens, which nobody can decrypt once the workspace's data key is gone.
  private async removeEach(which: SQL | undefined): Promise<void> {
    await this.context.inTransaction(async () => {
      const found = await this.context.db
        .select({
          teamId: integrationConnection.teamId,
          integration: integrationConnection.integration,
          owner: integrationConnection.owner,
          version: integrationConnection.version,
        })
        .from(integrationConnection)
        .where(which)
        // In one order, so two removals never wait for each other.
        .orderBy(
          integrationConnection.teamId,
          integrationConnection.integration,
          integrationConnection.owner,
        )
        .for('update');

      for (const each of found) {
        await this.context.db
          .delete(integrationConnection)
          .where(
            and(
              eq(integrationConnection.teamId, each.teamId),
              eq(integrationConnection.integration, each.integration),
              eq(integrationConnection.owner, each.owner),
              eq(integrationConnection.version, each.version),
            ),
          );
      }
    });
  }

  private async stored(connection: IntegrationConnection): Promise<void> {
    const written = {
      clientId: connection.client.value,
      accessToken: await this.encrypted(
        connection,
        'access',
        connection.accessToken.value,
      ),
      refreshToken: connection.refreshToken
        ? await this.encrypted(
            connection,
            'refresh',
            connection.refreshToken.value,
          )
        : null,
      expiresAt: connection.expiresAt,
      scopes: connection.scopes.map((each) => each.value).join(' '),
      linkedAccount: connection.linkedAccount,
      refreshFailedAt: connection.refreshFailedAt,
      refreshClaimedUntil: connection.refreshClaim?.until ?? null,
      connectedAt: connection.connectedAt,
      agreedOrigins: connection.agreed ? [...connection.agreed.origins] : null,
      agreedTokenUrl: connection.agreed?.tokenUrl ?? null,
    };

    if (connection.isNew) {
      try {
        await this.context.db.insert(integrationConnection).values({
          workspaceId: connection.workspaceId.value,
          teamId: connection.teamId.value,
          integration: connection.integration.value,
          owner: connection.owner.key,
          ...written,
        });
      } catch (error) {
        if (collided(error)) {
          throw new IntegrationConnectionVersionConflictError(
            connection.integration.value,
          );
        }

        throw error;
      }

      return;
    }

    const updated = await this.context.db
      .update(integrationConnection)
      .set({ ...written, version: connection.version + 1 })
      .where(asRead(connection))
      .returning({ integration: integrationConnection.integration });

    if (updated.length === 0) {
      throw new IntegrationConnectionVersionConflictError(
        connection.integration.value,
      );
    }
  }

  private encrypted(
    connection: IntegrationConnection,
    kind: TokenKind,
    plain: string,
  ): Promise<string> {
    return this.encryption.encrypt(
      connection.workspaceId.value,
      labelFor(
        connection.teamId.value,
        connection.integration.value,
        connection.owner.key,
        kind,
      ),
      Credential.of(plain),
    );
  }

  private async decrypted(
    row: Row,
    kind: TokenKind,
    ciphertext: string,
  ): Promise<string> {
    return (
      await this.encryption.decrypt(
        row.workspaceId,
        labelFor(row.teamId, row.integration, row.owner, kind),
        ciphertext,
      )
    ).revealed();
  }

  private async rehydrate(row: Row): Promise<IntegrationConnection> {
    return IntegrationConnection.rehydrate({
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      integration: IntegrationKey.rehydrate(row.integration),
      owner: ConnectionOwner.fromKey(row.owner),
      client: OAuth2ClientId.rehydrate(row.clientId),
      accessToken: AccessToken.of(
        await this.decrypted(row, 'access', row.accessToken),
      ),
      refreshToken: nonEmpty(row.refreshToken)
        ? RefreshToken.rehydrate(
            await this.decrypted(row, 'refresh', row.refreshToken),
          )
        : null,
      expiresAt: row.expiresAt,
      scopes: row.scopes ? row.scopes.split(' ').map(OAuthScope.rehydrate) : [],
      linkedAccount: row.linkedAccount,
      refreshFailedAt: row.refreshFailedAt,
      refreshClaim: row.refreshClaimedUntil
        ? RefreshClaim.until(row.refreshClaimedUntil)
        : null,
      agreed: agreedIn(row),
      connectedAt: row.connectedAt,
      version: row.version,
    });
  }
}
