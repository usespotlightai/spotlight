import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export type ConnectionMissingReason =
  | 'not-connected'
  | 'refresh-failed'
  | 'new-host'
  | 'no-requester'
  | 'not-a-member';

export class ConnectionMissing {
  private constructor(
    readonly integration: IntegrationKey,
    readonly integrationName: string,
    readonly personId: UserId | null,
    readonly because: ConnectionMissingReason,
    // The host that the owner of the connection did not agree to.
    readonly host: string | null,
  ) {}

  static of(input: {
    integration: IntegrationKey;
    integrationName: string;
    personId: UserId | null;
    because: ConnectionMissingReason;
    host?: string | null;
  }): ConnectionMissing {
    return new ConnectionMissing(
      input.integration,
      input.integrationName,
      input.personId,
      input.because,
      input.host ?? null,
    );
  }

  equals(other: ConnectionMissing): boolean {
    return (
      this.integration.equals(other.integration) &&
      this.because === other.because &&
      this.host === other.host &&
      (this.personId === null
        ? other.personId === null
        : other.personId !== null && this.personId.equals(other.personId))
    );
  }
}
