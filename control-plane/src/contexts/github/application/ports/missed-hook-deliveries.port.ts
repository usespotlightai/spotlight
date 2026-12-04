import type { HookDeliveryRequest } from '@github/application/ports/app-hook-deliveries.port';

export const MISSED_HOOK_DELIVERIES = Symbol('MISSED_HOOK_DELIVERIES');

export interface MissedHookDelivery {
  readonly guid: string;
  readonly attemptId: string;
}

export interface MissedHookDeliveriesPort {
  missed(): readonly MissedHookDelivery[];

  // The deliveries GitHub logged as answered, lately, that the receiver has not confirmed it holds. Another server answering at the same address takes them.
  answered(): readonly MissedHookDelivery[];

  confirmed(guid: string): void;

  requestOf(missed: MissedHookDelivery): Promise<HookDeliveryRequest>;

  recovered(guid: string): void;
}
