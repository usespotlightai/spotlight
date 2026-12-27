import type { BeginSlackConnectionCommand } from '@integrations/application/commands/begin-slack-connection.command';
import type {
  SlackSignInPort,
  SlackSignInStart,
} from '@integrations/application/ports/slack-sign-in.port';
import type { SlackAdministration } from '@integrations/application/services/slack-administration.service';
import { SlackUnavailableError } from '@integrations/domain/exceptions/slack-unavailable.error';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class BeginSlackConnectionHandler implements CommandHandlerPort<
  BeginSlackConnectionCommand,
  SlackSignInStart | null
> {
  constructor(
    private readonly administration: SlackAdministration,
    private readonly signIn: SlackSignInPort,
  ) {}

  async execute(
    command: BeginSlackConnectionCommand,
  ): Promise<SlackSignInStart | null> {
    try {
      const membership = await this.administration.of(
        command.slug,
        command.viewerId,
      );

      if (!membership) {
        return null;
      }

      if (!this.signIn.available) {
        throw new SlackUnavailableError();
      }

      return this.signIn.toConnect({
        workspaceId: membership.workspaceId,
        by: membership.viewer,
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
