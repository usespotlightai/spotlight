import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import type { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { ConnectionsStillChangingError } from '@integrations/domain/exceptions/connections-still-changing.error';
import type {
  IntegrationConnectionRepository,
  UndecidedConnection,
} from '@integrations/domain/repositories/integration-connection.repository';
import type { OAuth2ClientRegistrationRepository } from '@integrations/domain/repositories/oauth2-client-registration.repository';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const MAX_ATTEMPTS = 5;

export interface Settled {
  readonly decided: number;
  readonly left: number;
}

// Where a connection sends its token now, or null where nothing can be read from the definition.
type InUse = (
  connection: UndecidedConnection,
) => Promise<TokenDestinations | null>;

// Decides where a connection from before the agreement was stored may send its token: where the stored definition sends it at that moment. What is decided once stays, whatever the definition becomes.
export class AgreedDestinations {
  constructor(
    private readonly connections: IntegrationConnectionRepository,
    private readonly registrations: OAuth2ClientRegistrationRepository,
    private readonly defined: DefinedIntegrationsPort,
    private readonly runtime: IntegrationRuntimePort,
    private readonly logger: LoggerPort,
  ) {}

  async of(connection: IntegrationConnection): Promise<TokenDestinations> {
    return (
      (await this.settled(connection)).agreed ?? TokenDestinations.nowhere()
    );
  }

  // The connection with its agreement, or still without one where nothing can be read from the definition.
  async settled(
    connection: IntegrationConnection,
  ): Promise<IntegrationConnection> {
    let current = connection;

    for (
      let attempt = 1;
      !current.agreed && attempt <= MAX_ATTEMPTS;
      attempt++
    ) {
      const inUse = await this.inUseOn(current.teamId);
      const agreed = await inUse(current);

      if (!agreed) {
        this.unreadable(current);

        return current;
      }

      await this.connections.agree(current, agreed);

      const stored = await this.connections.of(
        current.teamId,
        current.integration,
        current.owner,
      );

      if (!stored) {
        return current;
      }

      current = stored;
    }

    return current;
  }

  // Before a definition changes or goes, so that its connections agree to nothing that comes after. One that cannot be read now counts as gone. The change does not go on while one is undecided.
  async settleBeforeChangeOf(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const undecided = await this.connections.undecidedOf(teamId, integration);

      if (undecided.length === 0) {
        return;
      }

      if (attempt > MAX_ATTEMPTS) {
        throw new ConnectionsStillChangingError(integration.value);
      }

      const inUse = await this.inUseOn(teamId);

      for (const connection of undecided) {
        const agreed = await inUse(connection);

        if (!agreed) {
          this.unreadable(connection);
        }

        await this.connections.agree(
          connection,
          agreed ?? TokenDestinations.nowhere(),
        );
      }
    }
  }

  // After a start. What it leaves out is decided when it is needed, or before its definition changes.
  async settleAll(): Promise<Settled> {
    const teams = new Map<string, UndecidedConnection[]>();

    for (const connection of await this.connections.undecided()) {
      const team = connection.teamId.value;
      const onTeam = teams.get(team) ?? [];

      onTeam.push(connection);
      teams.set(team, onTeam);
    }

    let decided = 0;
    let left = 0;

    for (const undecided of teams.values()) {
      const settled = await this.settledOnTeam(undecided);

      decided += settled;
      left += undecided.length - settled;
    }

    return { decided, left };
  }

  private async settledOnTeam(
    undecided: readonly UndecidedConnection[],
  ): Promise<number> {
    let inUse: InUse | null = null;
    let decided = 0;

    for (const connection of undecided) {
      try {
        inUse ??= await this.inUseOn(connection.teamId);

        if (await this.decided(connection, inUse)) {
          decided += 1;
        }
      } catch (error) {
        this.logger.error(
          { err: error, ...placeOf(connection) },
          'Deciding where a connection may send its token',
        );
      }
    }

    return decided;
  }

  // Also true where somebody else decided it, or where it is gone.
  private async decided(
    connection: UndecidedConnection,
    inUse: InUse,
  ): Promise<boolean> {
    let current: UndecidedConnection | undefined = connection;
    let reading = inUse;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const agreed = await reading(current);

      if (!agreed) {
        this.unreadable(current);

        return false;
      }

      if (await this.connections.agree(current, agreed)) {
        return true;
      }

      current = (
        await this.connections.undecidedOf(
          connection.teamId,
          connection.integration,
        )
      ).find((each) => each.owner.equals(connection.owner));

      if (!current) {
        return true;
      }

      reading = await this.inUseOn(connection.teamId);
    }

    return false;
  }

  private unreadable(connection: UndecidedConnection): void {
    this.logger.warn(
      placeOf(connection),
      'Could not decide where a connection may send its token, so it sends it nowhere',
    );
  }

  private async inUseOn(teamId: TeamId): Promise<InUse> {
    const definitions = await this.defined.ofTeam(teamId);
    const integrations = this.runtime.integrations(definitions);

    return async (connection) => {
      const integration = integrations.find((each) =>
        each.key.equals(connection.integration),
      );

      if (!integration) {
        return definitions.some(
          (each) => each.integration === connection.integration.value,
        )
          ? null
          : TokenDestinations.nowhere();
      }

      if (integration.tokenGoesTo.tokenUrl !== null) {
        return integration.tokenGoesTo;
      }

      const registration = await this.registrations.of(
        teamId,
        connection.integration,
      );

      return registration?.server &&
        connection.client.equals(registration.clientId)
        ? integration.tokenGoesTo.refreshingAt(registration.server.token)
        : integration.tokenGoesTo;
    };
  }
}

const placeOf = ({ teamId, integration, owner }: UndecidedConnection) => ({
  teamId: teamId.value,
  integration: integration.value,
  owner: owner.key,
});
