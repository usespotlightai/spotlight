import { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';

export const goingTo = (...origins: string[]): TokenDestinations =>
  TokenDestinations.of({ origins, tokenUrl: null });

// The token of a team's connection. The integration names these servers, and the team agreed to them.
export const tokenFor = (
  value: string,
  ...origins: string[]
): ConnectionToken =>
  ConnectionToken.of({
    access: AccessToken.of(value),
    integrationName: 'Demo',
    ofPerson: false,
    named: goingTo(...origins),
    agreed: goingTo(...origins),
  });

// Connections that were stored with what their owner agreed to.
export const agreedAsStored: AgreedDestinations = partial<AgreedDestinations>({
  of: async (connection) => connection.agreed ?? TokenDestinations.nowhere(),
  settled: async (connection) => connection,
  settleBeforeChangeOf: async () => {},
});
