import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { EgressAvailability } from '@runners/domain/services/egress-naming';
import type { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';

export interface SharedEgressUse {
  readonly runner: Runner;
  readonly pool: RunnerPool | null;
  readonly through: EgressReference;
  readonly availability: EgressAvailability;
}

// The traffic of the runner goes through this shared egress, because its pool names it.
export const usesSharedEgress = ({
  runner,
  pool,
  through,
  availability,
}: SharedEgressUse): boolean =>
  (pool?.belongsTo(runner.workspaceId) ?? false) &&
  (pool?.usesEgress(through) ?? false) &&
  availability === 'available';

// The shared egress puts the secrets of a run on its traffic, so it serves the runners of the platform pool only while the deployment sets the platform provisioner.
export const authorizesSharedEgress = (
  use: SharedEgressUse,
  platformPoolSet: boolean,
): boolean =>
  usesSharedEgress(use) &&
  !(use.pool?.lacksProvisioner(platformPoolSet) ?? false);
