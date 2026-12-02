import type { RunConfig } from '@maintenance/domain/value-objects/run-config';

export const RUN_CONFIGS = Symbol('MAINTENANCE_RUN_CONFIGS');

/** The station configs that runs used, by the fingerprint of each whole config. */
export interface RunConfigsPort {
  /** The configs Spotlight still has, by fingerprint; one it no longer has is left out. */
  configsOf(
    fingerprints: readonly string[],
  ): Promise<ReadonlyMap<string, RunConfig>>;
}
