import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { SlackPlatformPort } from '@integrations/application/ports/slack-platform.port';
import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import type { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import type { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import type { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { mayHaveActed } from '@shared-kernel/domain/services/may-have-acted';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** Keeps one Slack app for each agent of a connected workspace. Each step is saved before the next, so that a try after a failure goes on from there. */
export class AgentSlackApps {
  constructor(
    private readonly connections: SlackConnectionRepository,
    private readonly apps: AgentSlackAppRepository,
    private readonly agents: AgentsPort,
    private readonly teams: TeamDirectoryPort,
    private readonly slack: SlackPlatformPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // What stops one agent does not stop another.
  async followAll(workspaceId: WorkspaceId): Promise<void> {
    const connection = await this.connections.of(workspaceId);

    if (!connection?.isActive) {
      return;
    }

    const failures: unknown[] = [];

    for (const team of await this.teams.inWorkspace(workspaceId)) {
      for (const agent of await this.agents.ofTeam(team.id)) {
        try {
          await this.kept(connection, agent);
        } catch (error) {
          failures.push(error);
        }
      }
    }

    if (failures.length > 0) {
      throw failures[0];
    }
  }

  // Goes by the agent as it is now, whatever the order of its events.
  async follow(agentId: AgentId): Promise<void> {
    const agent = await this.agents.find(agentId);

    if (!agent) {
      return;
    }

    const connection = await this.connections.of(agent.workspaceId);

    if (connection?.isActive) {
      await this.kept(connection, agent);
    }
  }

  async deleted(agentId: AgentId): Promise<void> {
    const app = await this.apps.of(agentId);

    if (app) {
      await this.removed(app, await this.connections.of(app.workspaceId));
    }
  }

  async leave(workspaceId: WorkspaceId): Promise<void> {
    const connection = await this.connections.of(workspaceId);

    if (!connection || connection.isActive) {
      return;
    }

    for (const app of await this.apps.ofWorkspace(workspaceId)) {
      await this.removed(app, connection);
    }

    await this.connections.removeOf(workspaceId);
  }

  // Nobody can decrypt its tokens any more, so its apps stay at Slack until somebody there deletes them.
  async forget(workspaceId: WorkspaceId): Promise<void> {
    await this.apps.removeOfWorkspace(workspaceId);
    await this.connections.removeOf(workspaceId);
  }

  async installed(app: AgentSlackApp): Promise<AgentSlackApp> {
    const connection = await this.connections.of(app.workspaceId);

    return connection?.isActive ? this.withBot(connection, app) : app;
  }

  private async kept(
    connection: SlackConnection,
    agent: TeamAgent,
  ): Promise<void> {
    const created = await this.created(connection, agent);

    if (!created) {
      return;
    }

    await this.changed(
      connection,
      created.installsItself
        ? await this.withBot(connection, created.freeToChange(this.clock.now()))
        : created,
    );
  }

  // One change at a time, by the agent as it is once the app is read. A claim that a lost answer left says that nobody knows what Slack shows, so both go there again.
  private async changed(
    connection: SlackConnection,
    app: AgentSlackApp,
  ): Promise<void> {
    const agent = await this.agents.find(app.agentId);

    if (!agent || !app.credentials) {
      return;
    }

    const { appId } = app.credentials;
    const picture = SlackAppPicture.of(agent.avatar);

    if (app.shows(agent.name, picture)) {
      return;
    }

    const isSure = app.claimedAt === null;
    let current = await this.saved(app.claimedToChange(this.clock.now()));

    try {
      if (!isSure || app.name !== agent.name) {
        await this.slack.renameApp(connection.token, appId, agent.name);
        current = await this.saved(current.renamed(agent.name));
      }

      const taken =
        (isSure && app.picture?.equals(picture)) ||
        (await this.pictureTaken(connection, current, picture));

      await this.saved(current.changed(taken ? picture : null));
    } catch (error) {
      if (
        isSure &&
        error instanceof UpstreamError &&
        !mayHaveActed(error.status)
      ) {
        await this.saved(current.released());
      }

      throw error;
    }
  }

  // An app works without its picture, so a lasting no from Slack stops nothing.
  private async pictureTaken(
    connection: SlackConnection,
    app: AgentSlackApp,
    picture: SlackAppPicture,
  ): Promise<boolean> {
    if (!app.credentials) {
      return false;
    }

    try {
      await this.slack.setPicture(
        connection.token,
        app.credentials.appId,
        picture,
      );

      return true;
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.retryable) {
        throw error;
      }

      this.logger.warn(
        {
          err: error,
          workspaceId: app.workspaceId.value,
          agentId: app.agentId.value,
        },
        'Left the Slack app of an agent without its picture',
      );

      return false;
    }
  }

  // Null when the agent or the connection went meanwhile. An app made for them then has nobody left to delete it.
  private async created(
    connection: SlackConnection,
    agent: TeamAgent,
  ): Promise<AgentSlackApp | null> {
    const existing = await this.apps.of(agent.id);

    if (existing?.credentials) {
      return existing;
    }

    if (!(await this.stillWanted(connection, agent))) {
      return null;
    }

    const at = this.clock.now();
    const claimed = await this.saved(
      existing
        ? existing.claimedAgain(agent.name, at)
        : AgentSlackApp.claim({
            agentId: agent.id,
            workspaceId: agent.workspaceId,
            slackTeamId: connection.slackTeamId,
            name: agent.name,
            at,
          }),
    );

    const created = await this.createdAtSlack(connection, claimed);

    if (await this.stillWanted(connection, agent)) {
      return created;
    }

    await this.removed(created, connection);

    return null;
  }

  // Creating an app takes long enough for both to change.
  private async stillWanted(
    connection: SlackConnection,
    agent: TeamAgent,
  ): Promise<boolean> {
    const now = await this.connections.of(connection.workspaceId);

    return (
      now !== null &&
      now.isActive &&
      now.slackTeamId === connection.slackTeamId &&
      (await this.agents.find(agent.id)) !== null
    );
  }

  private async createdAtSlack(
    connection: SlackConnection,
    claimed: AgentSlackApp,
  ): Promise<AgentSlackApp> {
    const credentials = await this.madeAtSlack(connection, claimed);

    try {
      return await this.saved(claimed.created(credentials));
    } catch (error) {
      // Its agent was deleted meanwhile, so nothing would ever delete the app.
      await this.slack.deleteApp(connection.token, credentials.appId);

      throw error;
    }
  }

  // Where Slack may have made the app and only its answer is lost, the claim stays, so that no second app follows at once.
  private async madeAtSlack(
    connection: SlackConnection,
    claimed: AgentSlackApp,
  ): Promise<SlackAppCredentials> {
    try {
      return await this.slack.createApp(connection.token, claimed.name);
    } catch (error) {
      if (error instanceof UpstreamError && !mayHaveActed(error.status)) {
        await this.saved(claimed.released());
      } else {
        this.logger.warn(
          {
            err: error,
            workspaceId: claimed.workspaceId.value,
            agentId: claimed.agentId.value,
          },
          'Slack may have made an app for an agent that Spotlight does not know',
        );
      }

      throw error;
    }
  }

  private async withBot(
    connection: SlackConnection,
    app: AgentSlackApp,
  ): Promise<AgentSlackApp> {
    if (!app.credentials) {
      return app;
    }

    const install = await this.slack.install(
      connection.token,
      app.credentials.appId,
    );

    return this.saved(
      install.kind === 'installed'
        ? app.installed(install.bot)
        : app.waiting(install.installUrl),
    );
  }

  private async removed(
    app: AgentSlackApp,
    connection: SlackConnection | null,
  ): Promise<void> {
    if (app.credentials && connection) {
      await this.deletedAtSlack(connection, app.credentials.appId);
    }

    await this.apps.remove(app);
  }

  // Once Slack takes the token no more, nothing here can delete the app.
  private async deletedAtSlack(
    connection: SlackConnection,
    appId: SlackAppId,
  ): Promise<void> {
    try {
      await this.slack.deleteApp(connection.token, appId);
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.retryable) {
        throw error;
      }

      this.logger.warn(
        {
          err: error,
          workspaceId: connection.workspaceId.value,
          appId: appId.value,
        },
        'Left the Slack app of an agent behind',
      );
    }
  }

  private async saved(app: AgentSlackApp): Promise<AgentSlackApp> {
    await this.apps.save(app);

    const stored = await this.apps.of(app.agentId);

    if (!stored) {
      throw new InconsistentStateError(
        'slack app of an agent',
        'was removed while it was changed',
      );
    }

    return stored;
  }
}
