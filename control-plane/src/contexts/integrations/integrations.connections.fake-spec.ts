import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { IntegrationConnectionVersionConflictError } from '@integrations/domain/exceptions/integration-connection-version-conflict.error';
import type {
  IntegrationConnectionRepository,
  UndecidedConnection,
} from '@integrations/domain/repositories/integration-connection.repository';
import type { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const keyOf = (
  teamId: TeamId,
  integration: IntegrationKey,
  owner: ConnectionOwner,
) => `${teamId.value}:${integration.value}:${owner.key}`;

const storedAs = (
  connection: IntegrationConnection,
  version: number,
  agreed = connection.agreed,
) =>
  IntegrationConnection.rehydrate({
    workspaceId: connection.workspaceId,
    teamId: connection.teamId,
    integration: connection.integration,
    owner: connection.owner,
    client: connection.client,
    accessToken: connection.accessToken,
    refreshToken: connection.refreshToken,
    expiresAt: connection.expiresAt,
    scopes: connection.scopes,
    linkedAccount: connection.linkedAccount,
    refreshFailedAt: connection.refreshFailedAt,
    refreshClaim: connection.refreshClaim,
    agreed,
    connectedAt: connection.connectedAt,
    version,
  });

// As the table tells a connection from one that was removed and made again.
const isAsRead = (
  stored: IntegrationConnection | undefined,
  connection: IntegrationConnection,
): boolean =>
  stored?.version === connection.version &&
  stored.connectedAt.getTime() === connection.connectedAtAsRead.getTime();

export class InMemoryIntegrationConnections implements IntegrationConnectionRepository {
  readonly #stored = new Map<string, IntegrationConnection>();
  readonly saved: IntegrationConnection[] = [];
  readonly events: DomainEvent[] = [];
  // Owners whose agreement cannot be stored.
  readonly unwritable = new Set<string>();
  #conflicts = 0;
  readonly #beforeAgree: (() => void)[] = [];

  add(connection: IntegrationConnection): void {
    this.#stored.set(
      keyOf(connection.teamId, connection.integration, connection.owner),
      storedAs(connection, Math.max(connection.version, 1)),
    );
  }

  conflictOnNext(times = 1): void {
    this.#conflicts = times;
  }

  // Another server that writes between the reading of a connection and its agreement.
  beforeNextAgree(...writes: (() => void)[]): void {
    this.#beforeAgree.push(...writes);
  }

  bump(
    teamId: TeamId,
    integration: IntegrationKey,
    owner: ConnectionOwner,
  ): void {
    const key = keyOf(teamId, integration, owner);
    const stored = this.#stored.get(key);

    if (stored) {
      this.#stored.set(key, storedAs(stored, stored.version + 1));
    }
  }

  async of(
    teamId: TeamId,
    integration: IntegrationKey,
    owner: ConnectionOwner,
  ): Promise<IntegrationConnection | null> {
    return this.#stored.get(keyOf(teamId, integration, owner)) ?? null;
  }

  async save(connection: IntegrationConnection): Promise<void> {
    const key = keyOf(
      connection.teamId,
      connection.integration,
      connection.owner,
    );
    const stored = this.#stored.get(key);

    if (this.#conflicts > 0) {
      this.#conflicts--;
      if (stored) {
        this.#stored.set(key, storedAs(stored, stored.version + 1));
      }
      throw new IntegrationConnectionVersionConflictError(
        connection.integration.value,
      );
    }

    if (
      connection.isNew ? stored !== undefined : !isAsRead(stored, connection)
    ) {
      throw new IntegrationConnectionVersionConflictError(
        connection.integration.value,
      );
    }

    this.#stored.set(key, storedAs(connection, (stored?.version ?? 0) + 1));
    this.saved.push(connection);
    this.events.push(...connection.pullEvents());
  }

  async remove(connection: IntegrationConnection): Promise<void> {
    const key = keyOf(
      connection.teamId,
      connection.integration,
      connection.owner,
    );

    if (!isAsRead(this.#stored.get(key), connection)) {
      throw new IntegrationConnectionVersionConflictError(
        connection.integration.value,
      );
    }

    this.#stored.delete(key);
    this.events.push(...connection.pullEvents());
  }

  async expiringBefore(
    horizon: Date,
  ): Promise<readonly IntegrationConnection[]> {
    return [...this.#stored.values()].filter(
      (each) =>
        each.refreshToken !== null &&
        each.refreshFailedAt === null &&
        each.expiresAt !== null &&
        each.expiresAt.getTime() < horizon.getTime(),
    );
  }

  async removeOfTeam(teamId: TeamId): Promise<void> {
    this.removeWhere((each) => each.teamId.equals(teamId));
  }

  async undecided(): Promise<readonly UndecidedConnection[]> {
    return [...this.#stored.values()].filter((each) => each.agreed === null);
  }

  async undecidedOf(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<readonly UndecidedConnection[]> {
    return (await this.undecided()).filter(
      (each) =>
        each.teamId.equals(teamId) && each.integration.equals(integration),
    );
  }

  async agree(
    connection: UndecidedConnection,
    agreed: TokenDestinations,
  ): Promise<boolean> {
    if (this.unwritable.has(connection.owner.key)) {
      throw new Error('the database is away');
    }

    this.#beforeAgree.shift()?.();

    const key = keyOf(
      connection.teamId,
      connection.integration,
      connection.owner,
    );
    const stored = this.#stored.get(key);

    if (!stored || stored.agreed || stored.version !== connection.version) {
      return false;
    }

    this.#stored.set(key, storedAs(stored, stored.version + 1, agreed));

    return true;
  }

  async removeOfPerson(
    workspaceId: WorkspaceId,
    person: UserId,
  ): Promise<void> {
    this.removeWhere(
      (each) =>
        each.workspaceId.equals(workspaceId) &&
        each.owner.personId?.equals(person) === true,
    );
  }

  private removeWhere(gone: (each: IntegrationConnection) => boolean): void {
    for (const [key, each] of this.#stored) {
      if (gone(each)) {
        this.#stored.delete(key);
      }
    }
  }
}
