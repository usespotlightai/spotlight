import type { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import type { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const INTEGRATION_CONNECTIONS = Symbol('INTEGRATION_CONNECTIONS');

export interface ConnectionPlace {
  readonly teamId: TeamId;
  readonly integration: IntegrationKey;
  readonly owner: ConnectionOwner;
}

// A connection from before the agreement of its owner was stored. It is read without its tokens, so that one which cannot be decrypted stops nothing.
export interface UndecidedConnection extends ConnectionPlace {
  readonly client: OAuth2ClientId;
  readonly version: number;
}

export interface IntegrationConnectionRepository {
  of(
    teamId: TeamId,
    integration: IntegrationKey,
    owner: ConnectionOwner,
  ): Promise<IntegrationConnection | null>;

  save(connection: IntegrationConnection): Promise<void>;

  remove(connection: IntegrationConnection): Promise<void>;

  expiringBefore(horizon: Date): Promise<readonly IntegrationConnection[]>;

  ofTeam(teamId: TeamId): Promise<readonly IntegrationConnection[]>;

  undecided(): Promise<readonly UndecidedConnection[]>;

  undecidedOf(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<readonly UndecidedConnection[]>;

  // Stores the agreement and nothing else. False where somebody else wrote the connection since it was read, or decided it already.
  agree(
    connection: UndecidedConnection,
    agreed: TokenDestinations,
  ): Promise<boolean>;

  ofPerson(
    workspaceId: WorkspaceId,
    person: UserId,
  ): Promise<readonly IntegrationConnection[]>;
}
