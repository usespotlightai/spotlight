import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const CONNECTED_INTEGRATIONS = Symbol('CONNECTED_INTEGRATIONS');

export interface ConnectedIntegration {
  readonly integration: string;
  readonly linkedAccount: string | null;
  readonly client: string;
  readonly refreshFailedAt: Date | null;
  readonly agreed: TokenDestinations | null;
}

export interface ConnectedIntegrationsPort {
  ofTeam(teamId: TeamId): Promise<readonly ConnectedIntegration[]>;
}
