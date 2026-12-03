import type { HookDeliveryRequest } from '@github/application/ports/app-hook-deliveries.port';

export const MISSED_HOOK_DELIVERIES = Symbol('MISSED_HOOK_DELIVERIES');

export interface MissedHookDelivery {
  readonly guid: string;
  readonly attemptId: string;
}

export interface MissedHookDeliveriesPort {
  // The deliveries GitHub could not deliver and that have not arrived since, oldest first.
  missed(): readonly MissedHookDelivery[];

  requestOf(missed: MissedHookDelivery): Promise<HookDeliveryRequest>;

  // Spotlight took the delivery in another way, so GitHub need not deliver it again.
  recovered(guid: string): void;
}
