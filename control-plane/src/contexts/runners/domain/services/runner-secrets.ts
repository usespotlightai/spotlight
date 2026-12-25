import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';

// A runner of a pool or trust of the workspace may use secrets, also once that is gone. A runner of the platform pool may only while the deployment sets the platform provisioner and the operator allows the pool runs that use secrets.
export const runnerMayUseSecrets = (input: {
  readonly runner: Runner;
  readonly pool: RunnerPool | null;
  readonly platformPoolSet: boolean;
}): boolean =>
  input.pool
    ? !input.pool.lacksProvisioner(input.platformPoolSet) &&
      input.pool.takes({ kind: 'run', usesSecrets: true })
    : !input.runner.isPlatform;
