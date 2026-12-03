import type { HookDeliveryRequest } from '@github/application/ports/app-hook-deliveries.port';

export const MISSED_HOOK_DELIVERIES = Symbol('MISSED_HOOK_DELIVERIES');

export interface MissedHookDelivery {
  readonly guid: string;
  readonly attemptId: string;
}

export interface MissedHookDeliveriesPort {
  missed(): readonly MissedHookDelivery[];

  requestOf(missed: MissedHookDelivery): Promise<HookDeliveryRequest>;

  recovered(guid: string): void;
}
