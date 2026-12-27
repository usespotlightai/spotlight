import type { BeginSlackAppInstallCommand } from '@integrations/application/commands/begin-slack-app-install.command';
import type {
  SlackSignInPort,
  SlackSignInStart,
} from '@integrations/application/ports/slack-sign-in.port';
import type { AgentSlackApps } from '@integrations/application/services/agent-slack-apps.service';
import type { SlackAdministration } from '@integrations/application/services/slack-administration.service';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export type SlackAppInstallStart =
  | { readonly kind: 'installed' }
  | { readonly kind: 'needs-person'; readonly start: SlackSignInStart | null };

/** Tries again to install the app of an agent, as an admin of Slack may have said yes meanwhile. */
export class BeginSlackAppInstallHandler implements CommandHandlerPort<
  BeginSlackAppInstallCommand,
  SlackAppInstallStart | null
> {
  constructor(
    private readonly administration: SlackAdministration,
    private readonly apps: AgentSlackAppRepository,
    private readonly keeping: AgentSlackApps,
    private readonly signIn: SlackSignInPort,
  ) {}

  async execute(
    command: BeginSlackAppInstallCommand,
  ): Promise<SlackAppInstallStart | null> {
    try {
      const membership = await this.administration.of(
        command.slug,
        command.viewerId,
      );
      const agentId = AgentId.of(command.agentId);
      const app = await this.apps.of(agentId);

      if (!membership || !app?.workspaceId.equals(membership.workspaceId)) {
        return null;
      }

      const tried = app.bot ? app : await this.keeping.installed(app);

      if (tried.bot) {
        return { kind: 'installed' };
      }

      return {
        kind: 'needs-person',
        start: nonEmpty(tried.installUrl)
          ? this.signIn.toInstall(
              {
                workspaceId: membership.workspaceId,
                by: membership.viewer,
                agentId,
              },
              tried.installUrl,
            )
          : null,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
