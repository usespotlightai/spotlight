import type { ConnectionOwnerKind } from '@integrations/domain/value-objects/connection-owner.vo';

export interface OfferedServerDto {
  readonly origin: string;
  readonly added: boolean;
}

export interface ConnectionOfferDto {
  readonly integration: string;
  readonly name: string;
  readonly owner: ConnectionOwnerKind;
  readonly changedBy: string | null;
  readonly changedAt: Date | null;
  readonly servers: readonly OfferedServerDto[];
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly tokenUrlAdded: boolean;
  readonly scopes: readonly string[];
}
