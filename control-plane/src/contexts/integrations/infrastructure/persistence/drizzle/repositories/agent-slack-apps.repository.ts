import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import { AgentSlackAppVersionConflictError } from '@integrations/domain/exceptions/agent-slack-app-version-conflict.error';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { agentSlackApp } from '@integrations/infrastructure/persistence/drizzle/schemas/integration.schema';
import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Credential } from '@secrets/application/contracts/credential.contract';
import type { CredentialEncryptionPort } from '@secrets/application/ports/credential-encryption.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq } from 'drizzle-orm';

type Row = typeof agentSlackApp.$inferSelect;

type Sealed = 'client-secret' | 'signing-secret' | 'bot-token';

const labelFor = (agentId: string, sealed: Sealed): string =>
  ['agent-slack-app', agentId, sealed].join(':');

const asRead = (app: AgentSlackApp) =>
  and(
    eq(agentSlackApp.agentId, app.agentId.value),
    eq(agentSlackApp.version, app.version),
  );

export class DrizzleAgentSlackApps implements AgentSlackAppRepository {
  constructor(
    private readonly context: DrizzleContext,
    private readonly encryption: CredentialEncryptionPort,
  ) {}

  async of(agentId: AgentId): Promise<AgentSlackApp | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(agentSlackApp)
        .where(eq(agentSlackApp.agentId, agentId.value))
        .limit(1),
    );

    return row ? this.rehydrate(row) : null;
  }

  async withAppId(appId: SlackAppId): Promise<AgentSlackApp | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(agentSlackApp)
        .where(eq(agentSlackApp.appId, appId.value))
        .limit(1),
    );

    return row ? this.rehydrate(row) : null;
  }

  async ofWorkspace(
    workspaceId: WorkspaceId,
  ): Promise<readonly AgentSlackApp[]> {
    const rows = await this.context.db
      .select()
      .from(agentSlackApp)
      .where(eq(agentSlackApp.workspaceId, workspaceId.value))
      .orderBy(asc(agentSlackApp.agentId));

    return Promise.all(rows.map((row) => this.rehydrate(row)));
  }

  async save(app: AgentSlackApp): Promise<void> {
    const { credentials, bot } = app;
    const written = {
      slackTeamId: app.slackTeamId,
      name: app.name,
      picture: app.picture?.value ?? null,
      claimedAt: app.claimedAt,
      appId: credentials?.appId.value ?? null,
      clientId: credentials?.clientId.value ?? null,
      clientSecret: await this.sealed(
        app,
        'client-secret',
        credentials?.clientSecret,
      ),
      signingSecret: await this.sealed(
        app,
        'signing-secret',
        credentials?.signingSecret,
      ),
      botUserId: bot?.userId ?? null,
      botToken: await this.sealed(app, 'bot-token', bot?.token),
      installUrl: app.installUrl,
      removedAt: app.removedAt,
    };
    const saved = app.isNew
      ? await this.context.db
          .insert(agentSlackApp)
          .values({
            agentId: app.agentId.value,
            workspaceId: app.workspaceId.value,
            ...written,
          })
          .onConflictDoNothing()
          .returning({ agentId: agentSlackApp.agentId })
      : await this.context.db
          .update(agentSlackApp)
          .set({ ...written, version: app.version + 1 })
          .where(asRead(app))
          .returning({ agentId: agentSlackApp.agentId });

    if (saved.length === 0) {
      throw new AgentSlackAppVersionConflictError(app.agentId.value);
    }
  }

  async remove(app: AgentSlackApp): Promise<void> {
    const removed = await this.context.db
      .delete(agentSlackApp)
      .where(asRead(app))
      .returning({ agentId: agentSlackApp.agentId });

    if (removed.length === 0) {
      throw new AgentSlackAppVersionConflictError(app.agentId.value);
    }
  }

  async removeOfWorkspace(workspaceId: WorkspaceId): Promise<void> {
    await this.context.inTransaction(async () => {
      const found = await this.context.db
        .select({
          agentId: agentSlackApp.agentId,
          version: agentSlackApp.version,
        })
        .from(agentSlackApp)
        .where(eq(agentSlackApp.workspaceId, workspaceId.value))
        // In one order, so two removals never wait for each other.
        .orderBy(asc(agentSlackApp.agentId))
        .for('update');

      for (const each of found) {
        await this.context.db
          .delete(agentSlackApp)
          .where(
            and(
              eq(agentSlackApp.agentId, each.agentId),
              eq(agentSlackApp.version, each.version),
            ),
          );
      }
    });
  }

  private async sealed(
    app: AgentSlackApp,
    sealed: Sealed,
    secret: { readonly value: string } | undefined,
  ): Promise<string | null> {
    return secret
      ? this.encryption.encrypt(
          app.workspaceId.value,
          labelFor(app.agentId.value, sealed),
          Credential.of(secret.value),
        )
      : null;
  }

  private async opened(
    row: Row,
    sealed: Sealed,
    stored: string,
  ): Promise<string> {
    return (
      await this.encryption.decrypt(
        row.workspaceId,
        labelFor(row.agentId, sealed),
        stored,
      )
    ).revealed();
  }

  private async rehydrate(row: Row): Promise<AgentSlackApp> {
    return AgentSlackApp.rehydrate({
      agentId: AgentId.of(row.agentId),
      workspaceId: WorkspaceId.of(row.workspaceId),
      slackTeamId: row.slackTeamId,
      name: row.name,
      picture: nonEmpty(row.picture)
        ? SlackAppPicture.rehydrate(row.picture)
        : null,
      claimedAt: row.claimedAt,
      credentials:
        nonEmpty(row.appId) &&
        nonEmpty(row.clientId) &&
        nonEmpty(row.clientSecret) &&
        nonEmpty(row.signingSecret)
          ? SlackAppCredentials.of({
              appId: SlackAppId.rehydrate(row.appId),
              clientId: OAuth2ClientId.rehydrate(row.clientId),
              clientSecret: ClientSecret.rehydrate(
                await this.opened(row, 'client-secret', row.clientSecret),
              ),
              signingSecret: ClientSecret.rehydrate(
                await this.opened(row, 'signing-secret', row.signingSecret),
              ),
            })
          : null,
      bot:
        nonEmpty(row.botUserId) && nonEmpty(row.botToken)
          ? SlackBot.of({
              userId: row.botUserId,
              token: AccessToken.of(
                await this.opened(row, 'bot-token', row.botToken),
              ),
            })
          : null,
      installUrl: row.installUrl,
      removedAt: row.removedAt,
      version: row.version,
    });
  }
}
