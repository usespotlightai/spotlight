import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { SlackConnectionDto } from '@integrations/application/dto/slack-connection.dto';
import type { SlackSignInPort } from '@integrations/application/ports/slack-sign-in.port';
import type { ReadSlackConnectionQuery } from '@integrations/application/queries/read-slack-connection.query';
import type { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const statusOf = (
  connection: SlackConnection | null,
): SlackConnectionDto['status'] => {
  if (!connection) {
    return 'not-connected';
  }

  return connection.isActive ? 'connected' : 'disconnecting';
};

export class ReadSlackConnectionHandler implements QueryHandlerPort<
  ReadSlackConnectionQuery,
  SlackConnectionDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly signIn: SlackSignInPort,
    private readonly connections: SlackConnectionRepository,
    private readonly apps: AgentSlackAppRepository,
  ) {}

  async execute(
    query: ReadSlackConnectionQuery,
  ): Promise<SlackConnectionDto | null> {
    try {
      const membership = await this.access.inWorkspace(
        query.slug,
        UserId.of(query.viewerId),
      );

      if (!membership) {
        return null;
      }

      const [connection, apps] = await Promise.all([
        this.connections.of(membership.workspaceId),
        this.apps.ofWorkspace(membership.workspaceId),
      ]);

      return {
        available: this.signIn.available,
        status: statusOf(connection),
        account: connection?.slackTeamName ?? null,
        agents: apps.map((each) => ({
          agentId: each.agentId.value,
          status: each.status,
        })),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
