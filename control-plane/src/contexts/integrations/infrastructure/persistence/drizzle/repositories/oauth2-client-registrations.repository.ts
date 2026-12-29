import { OAuth2ClientRegistration } from '@integrations/domain/aggregates/oauth2-client-registration.aggregate';
import { OAuth2ClientRegistrationVersionConflictError } from '@integrations/domain/exceptions/oauth2-client-registration-version-conflict.error';
import type { OAuth2ClientRegistrationRepository } from '@integrations/domain/repositories/oauth2-client-registration.repository';
import { AuthorizationServer } from '@integrations/domain/value-objects/authorization-server.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { OAuth2Endpoint } from '@integrations/domain/value-objects/oauth2-endpoint.vo';
import { oauth2ClientRegistration } from '@integrations/infrastructure/persistence/drizzle/schemas/integration.schema';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Credential } from '@secrets/application/contracts/credential.contract';
import type { CredentialEncryptionPort } from '@secrets/application/ports/credential-encryption.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

type Row = typeof oauth2ClientRegistration.$inferSelect;

const labelFor = (teamId: string, integration: string): string =>
  ['oauth2-client', teamId, integration, 'secret'].join(':');

export class DrizzleOAuth2ClientRegistrations implements OAuth2ClientRegistrationRepository {
  constructor(
    private readonly context: DrizzleContext,
    private readonly encryption: CredentialEncryptionPort,
  ) {}

  async of(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<OAuth2ClientRegistration | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(oauth2ClientRegistration)
        .where(
          and(
            eq(oauth2ClientRegistration.teamId, teamId.value),
            eq(oauth2ClientRegistration.integration, integration.value),
          ),
        )
        .limit(1),
    );

    return found ? this.rehydrate(found) : null;
  }

  async save(registration: OAuth2ClientRegistration): Promise<void> {
    const written = {
      registrationEndpoint: registration.registrationEndpoint.value,
      redirectUri: registration.redirectUri.value,
      issuer: registration.server?.issuer ?? null,
      authorizeEndpoint: registration.server?.authorize ?? null,
      tokenEndpoint: registration.server?.token ?? null,
      clientId: registration.clientId.value,
      clientSecret: registration.clientSecret
        ? await this.encryption.encrypt(
            registration.workspaceId.value,
            labelFor(registration.teamId.value, registration.integration.value),
            Credential.of(registration.clientSecret.value),
          )
        : null,
      secretExpiresAt: registration.secretExpiresAt,
      registeredAt: registration.registeredAt,
    };

    const saved = registration.isNew
      ? await this.context.db
          .insert(oauth2ClientRegistration)
          .values({
            workspaceId: registration.workspaceId.value,
            teamId: registration.teamId.value,
            integration: registration.integration.value,
            ...written,
          })
          .onConflictDoNothing()
          .returning({ integration: oauth2ClientRegistration.integration })
      : await this.context.db
          .update(oauth2ClientRegistration)
          .set({
            ...written,
            version: registration.version + 1,
          })
          .where(
            and(
              eq(oauth2ClientRegistration.teamId, registration.teamId.value),
              eq(
                oauth2ClientRegistration.integration,
                registration.integration.value,
              ),
              eq(oauth2ClientRegistration.version, registration.version),
            ),
          )
          .returning({ integration: oauth2ClientRegistration.integration });

    if (saved.length === 0) {
      throw new OAuth2ClientRegistrationVersionConflictError(
        registration.integration.value,
      );
    }
  }

  // Never reads the secrets, which nobody can decrypt once the workspace's data key is gone.
  async removeOfTeam(teamId: TeamId): Promise<void> {
    await this.context.inTransaction(async () => {
      const found = await this.context.db
        .select({
          integration: oauth2ClientRegistration.integration,
          version: oauth2ClientRegistration.version,
        })
        .from(oauth2ClientRegistration)
        .where(eq(oauth2ClientRegistration.teamId, teamId.value))
        // In one order, so two removals never wait for each other.
        .orderBy(oauth2ClientRegistration.integration)
        .for('update');

      for (const each of found) {
        await this.context.db
          .delete(oauth2ClientRegistration)
          .where(
            and(
              eq(oauth2ClientRegistration.teamId, teamId.value),
              eq(oauth2ClientRegistration.integration, each.integration),
              eq(oauth2ClientRegistration.version, each.version),
            ),
          );
      }
    });
  }

  private async rehydrate(row: Row): Promise<OAuth2ClientRegistration> {
    return OAuth2ClientRegistration.rehydrate({
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      integration: IntegrationKey.rehydrate(row.integration),
      registrationEndpoint: OAuth2Endpoint.rehydrate(row.registrationEndpoint),
      redirectUri: OAuth2Endpoint.rehydrate(row.redirectUri),
      server:
        nonEmpty(row.issuer) &&
        nonEmpty(row.authorizeEndpoint) &&
        nonEmpty(row.tokenEndpoint)
          ? AuthorizationServer.of({
              issuer: row.issuer,
              authorize: row.authorizeEndpoint,
              token: row.tokenEndpoint,
            })
          : null,
      clientId: OAuth2ClientId.rehydrate(row.clientId),
      clientSecret: nonEmpty(row.clientSecret)
        ? ClientSecret.rehydrate(
            (
              await this.encryption.decrypt(
                row.workspaceId,
                labelFor(row.teamId, row.integration),
                row.clientSecret,
              )
            ).revealed(),
          )
        : null,
      secretExpiresAt: row.secretExpiresAt,
      registeredAt: row.registeredAt,
      version: row.version,
    });
  }
}
