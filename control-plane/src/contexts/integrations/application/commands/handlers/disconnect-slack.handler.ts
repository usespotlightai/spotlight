import type { DisconnectSlackCommand } from '@integrations/application/commands/disconnect-slack.command';
import type { SlackAdministration } from '@integrations/application/services/slack-administration.service';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

export class DisconnectSlackHandler implements CommandHandlerPort<
  DisconnectSlackCommand,
  boolean
> {
  constructor(
    private readonly administration: SlackAdministration,
    private readonly connections: SlackConnectionRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: DisconnectSlackCommand): Promise<boolean> {
    try {
      const membership = await this.administration.of(
        command.slug,
        command.viewerId,
      );

      if (!membership) {
        return false;
      }

      return await this.transaction.inTransaction(async () => {
        const connection = await this.connections.of(membership.workspaceId);

        if (!connection) {
          return false;
        }

        if (connection.isActive) {
          await this.connections.save(
            connection.disconnected(this.clock.now()),
          );
        }

        return true;
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
