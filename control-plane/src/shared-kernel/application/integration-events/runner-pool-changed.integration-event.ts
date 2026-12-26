export const RUNNER_POOL_CHANGED = 'runners.runner-pool-changed.v1';

export type RunnerPoolChangedIntegrationEvent = {
  readonly kind: typeof RUNNER_POOL_CHANGED;
  readonly workspaceId: string;
};
