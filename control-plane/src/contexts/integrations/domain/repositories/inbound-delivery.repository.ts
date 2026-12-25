import type {
  DeliveryKey,
  DeliveryVersion,
  FinishedDelivery,
  InboundDelivery,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const INBOUND_DELIVERIES = Symbol('INBOUND_DELIVERIES');

export interface InboundDeliveryRepository {
  // Throws an InboundDeliveryTooLargeError for one that would be too large to load again.
  add(delivery: InboundDelivery): Promise<boolean>;

  // The ones of the ids that a delivery of the integration was received under.
  receivedAmong(
    integration: IntegrationKey,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>>;

  // The first ones to claim, in the order they are due. A delivery can be large, so only the one that is claimed is loaded.
  claimCandidates(now: Date, max: number): Promise<readonly DeliveryKey[]>;

  // Throws an InboundDeliveryTooLargeError for a stored one that is too large to load.
  current(delivery: DeliveryKey): Promise<InboundDelivery | null>;

  addressedTo(teamId: TeamId, max: number): Promise<readonly DeliveryVersion[]>;

  finishedBefore(at: Date, max: number): Promise<readonly FinishedDelivery[]>;

  // The deliveries received at or after the time that Spotlight gave up on, oldest first.
  failedSince(since: Date, max: number): Promise<readonly DeliveryKey[]>;

  save(delivery: InboundDelivery): Promise<void>;

  remove(delivery: DeliveryVersion): Promise<void>;
}
