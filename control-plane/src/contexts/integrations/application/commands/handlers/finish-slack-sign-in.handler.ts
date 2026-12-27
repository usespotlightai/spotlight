import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { FinishSlackSignInCommand } from '@integrations/application/commands/finish-slack-sign-in.command';
import type {
  SlackIntent,
  SlackSignInPort,
} from '@integrations/application/ports/slack-sign-in.port';
import { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import { OtherSlackWorkspaceError } from '@integrations/domain/exceptions/other-slack-workspace.error';
import { SlackDisconnectingError } from '@integrations/domain/exceptions/slack-disconnecting.error';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export type SlackSignInEnd =
  | { readonly kind: 'connected'; readonly slug: string }
  | {
      readonly kind: 'refused';
      readonly slug: string | null;
      readonly reason: SlackSignInRefusal;
    };

export type SlackSignInRefusal =
  | 'expired'
  | 'not-allowed'
  | 'slack-refused'
  | 'other-workspace'
  | 'disconnecting';

/** Takes what Slack gives once a person said yes there, for the workspace or for the app of one agent. */
export class FinishSlackSignInHandler implements CommandHandlerPort<
  FinishSlackSignInCommand,
  SlackSignInEnd
> {
  constructor(
    private readonly signIn: SlackSignInPort,
    private readonly access: WorkspaceAccessPort,
    private readonly workspaces: WorkspaceReaderPort,
    private readonly connections: SlackConnectionRepository,
    private readonly apps: AgentSlackAppRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(command: FinishSlackSignInCommand): Promise<SlackSignInEnd> {
    try {
      const intent = await this.signIn.returned({
        state: command.state,
        nonce: command.nonce,
        viewer: UserId.of(command.viewerId),
      });

      if (!intent) {
        return { kind: 'refused', slug: null, reason: 'expired' };
      }

      const slug = await this.workspaces.slugOf(intent.workspaceId);
      const membership =
        slug === null ? null : await this.access.inWorkspace(slug, intent.by);
      const refusal = membership?.isAdmin
        ? await this.taken(intent, command.code)
        : 'not-allowed';

      if (refusal === null && slug !== null) {
        return { kind: 'connected', slug };
      }

      const reason = refusal ?? 'not-allowed';

      this.logger.info(
        { workspaceId: intent.workspaceId.value, reason },
        'Did not finish a sign-in at Slack',
      );

      return { kind: 'refused', slug, reason };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private taken(
    intent: SlackIntent,
    code: string,
  ): Promise<SlackSignInRefusal | null> {
    return intent.agentId
      ? this.installed(intent, intent.agentId, code)
      : this.connected(intent, code);
  }

  private async connected(
    { workspaceId, by }: SlackIntent,
    code: string,
  ): Promise<SlackSignInRefusal | null> {
    const grant = await this.signIn.connected(code);

    if (!grant) {
      return 'slack-refused';
    }

    try {
      await this.transaction.inTransaction(async () => {
        const existing = await this.connections.of(workspaceId);
        const signedIn = { ...grant, by, at: this.clock.now() };

        await this.connections.save(
          existing
            ? existing.reconnected(signedIn)
            : SlackConnection.connect(workspaceId, signedIn),
        );
      });

      return null;
    } catch (error) {
      if (error instanceof OtherSlackWorkspaceError) {
        return 'other-workspace';
      }

      if (error instanceof SlackDisconnectingError) {
        return 'disconnecting';
      }

      throw error;
    }
  }

  private async installed(
    { workspaceId }: SlackIntent,
    agentId: AgentId,
    code: string,
  ): Promise<SlackSignInRefusal | null> {
    const app = await this.apps.of(agentId);

    if (!app?.credentials || !app.workspaceId.equals(workspaceId)) {
      return 'expired';
    }

    const grant = await this.signIn.installed(code, app.credentials);

    if (!grant || grant.appId !== app.credentials.appId.value) {
      return 'slack-refused';
    }

    if (grant.slackTeamId !== app.slackTeamId) {
      return 'other-workspace';
    }

    await this.apps.save(app.installed(grant.bot));

    return null;
  }
}
