import type { InboundDelivery } from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const INBOUND_DELIVERIES = Symbol('INBOUND_DELIVERIES');

export interface InboundDeliveryRepository {
  add(delivery: InboundDelivery): Promise<boolean>;

  // The ones of the ids that a delivery of the integration was received under.
  receivedAmong(
    integration: IntegrationKey,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>>;

  claimCandidates(now: Date, max: number): Promise<readonly InboundDelivery[]>;

  current(delivery: InboundDelivery): Promise<InboundDelivery | null>;

  addressedTo(teamId: TeamId, max: number): Promise<readonly InboundDelivery[]>;

  finishedBefore(at: Date, max: number): Promise<readonly InboundDelivery[]>;

  // The deliveries received at or after the time that Spotlight gave up on, oldest first.
  failedSince(since: Date, max: number): Promise<readonly InboundDelivery[]>;

  save(delivery: InboundDelivery): Promise<void>;

  remove(delivery: InboundDelivery): Promise<void>;
}
