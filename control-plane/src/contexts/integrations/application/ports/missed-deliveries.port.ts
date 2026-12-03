import type { Delivered } from '@integrations/application/ports/webhook-provider.port';

export const MISSED_DELIVERIES = Symbol('MISSED_DELIVERIES');

export interface MissedDelivery {
  readonly id: string;
  readonly attempt: string;
}

export interface MissedDeliveriesPort {
  readonly integration: string;

  missed(): readonly MissedDelivery[];

  read(missed: MissedDelivery): Promise<Delivered>;

  recovered(missed: MissedDelivery): void;
}
