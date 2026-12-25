import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { EgressAvailability } from '@runners/domain/services/egress-naming';
import type { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';

// The shared egress puts the secrets of a run on its traffic, so it serves the runners of the platform pool only while the deployment sets the platform provisioner.
export const authorizesSharedEgress = (input: {
  readonly runner: Runner;
  readonly pool: RunnerPool | null;
  readonly through: EgressReference;
  readonly availability: EgressAvailability;
  readonly platformPoolSet: boolean;
}): boolean =>
  (input.pool?.belongsTo(input.runner.workspaceId) ?? false) &&
  (input.pool?.usesEgress(input.through) ?? false) &&
  (input.pool?.isBacked(input.platformPoolSet) ?? false) &&
  input.availability === 'available';
