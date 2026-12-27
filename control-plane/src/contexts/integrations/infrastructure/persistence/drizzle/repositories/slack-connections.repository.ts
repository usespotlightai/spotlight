import { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import { SlackConnectionVersionConflictError } from '@integrations/domain/exceptions/slack-connection-version-conflict.error';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { slackConnection } from '@integrations/infrastructure/persistence/drizzle/schemas/integration.schema';
import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Credential } from '@secrets/application/contracts/credential.contract';
import type { CredentialEncryptionPort } from '@secrets/application/ports/credential-encryption.port';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

const labelFor = (workspaceId: string): string =>
  ['slack-connection', workspaceId, 'token'].join(':');

export class DrizzleSlackConnections implements SlackConnectionRepository {
  constructor(
    private readonly context: DrizzleContext,
    private readonly events: DomainEventDispatcher,
    private readonly encryption: CredentialEncryptionPort,
  ) {}

  async of(workspaceId: WorkspaceId): Promise<SlackConnection | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(slackConnection)
        .where(eq(slackConnection.workspaceId, workspaceId.value))
        .limit(1),
    );

    return row
      ? SlackConnection.rehydrate({
          workspaceId: WorkspaceId.of(row.workspaceId),
          slackTeamId: row.slackTeamId,
          slackTeamName: row.slackTeamName,
          token: AccessToken.of(
            (
              await this.encryption.decrypt(
                row.workspaceId,
                labelFor(row.workspaceId),
                row.token,
              )
            ).revealed(),
          ),
          connectedBy: UserId.of(row.connectedBy),
          connectedAt: row.connectedAt,
          disconnectedAt: row.disconnectedAt,
          version: row.version,
        })
      : null;
  }

  async save(connection: SlackConnection): Promise<void> {
    const workspaceId = connection.workspaceId.value;
    const written = {
      slackTeamId: connection.slackTeamId,
      slackTeamName: connection.slackTeamName,
      token: await this.encryption.encrypt(
        workspaceId,
        labelFor(workspaceId),
        Credential.of(connection.token.value),
      ),
      connectedBy: connection.connectedBy.value,
      connectedAt: connection.connectedAt,
      disconnectedAt: connection.disconnectedAt,
    };

    await this.context.inTransaction(async () => {
      const saved = connection.isNew
        ? await this.context.db
            .insert(slackConnection)
            .values({ workspaceId, ...written })
            .onConflictDoNothing()
            .returning({ workspaceId: slackConnection.workspaceId })
        : await this.context.db
            .update(slackConnection)
            .set({ ...written, version: connection.version + 1 })
            .where(
              and(
                eq(slackConnection.workspaceId, workspaceId),
                eq(slackConnection.version, connection.version),
              ),
            )
            .returning({ workspaceId: slackConnection.workspaceId });

      if (saved.length === 0) {
        throw new SlackConnectionVersionConflictError();
      }

      await this.events.dispatch(connection.pullEvents());
    });
  }

  async removeOf(workspaceId: WorkspaceId): Promise<void> {
    await this.context.inTransaction(async () => {
      const found = firstOf(
        await this.context.db
          .select({ version: slackConnection.version })
          .from(slackConnection)
          .where(eq(slackConnection.workspaceId, workspaceId.value))
          .for('update'),
      );

      if (found) {
        await this.context.db
          .delete(slackConnection)
          .where(
            and(
              eq(slackConnection.workspaceId, workspaceId.value),
              eq(slackConnection.version, found.version),
            ),
          );
      }
    });
  }
}
