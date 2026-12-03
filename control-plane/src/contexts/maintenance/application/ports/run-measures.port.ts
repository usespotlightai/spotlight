import type { RunContextReading } from '@maintenance/domain/services/pattern-signal';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const RUN_MEASURES = Symbol('MAINTENANCE_RUN_MEASURES');

export interface RunMeasure {
  readonly context: RunContextReading | null;
  readonly cost: SpentCost | null;
}

// What runs used of their context window and what they cost, for any run, a replay's too.
export interface RunMeasuresPort {
  of(runIds: readonly RunId[]): Promise<ReadonlyMap<string, RunMeasure>>;
}
