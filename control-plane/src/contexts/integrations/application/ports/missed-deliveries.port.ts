import type { UnverifiedDelivery } from '@integrations/application/ports/webhook-provider.port';

export const MISSED_DELIVERIES = Symbol('MISSED_DELIVERIES');

export interface MissedDelivery {
  readonly id: string;
  readonly attempt: string;
}

export interface MissedDeliveriesPort {
  readonly integration: string;

  missed(): readonly MissedDelivery[];

  // The deliveries the provider logged as answered, which may have reached another server at the same address.
  answered(): readonly MissedDelivery[];

  confirmed(missed: MissedDelivery): void;

  read(missed: MissedDelivery): Promise<UnverifiedDelivery>;

  recovered(missed: MissedDelivery): void;
}
