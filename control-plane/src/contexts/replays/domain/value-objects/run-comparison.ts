import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// A run whose change is compared with that of another one.
export interface RunComparison {
  readonly runId: RunId;
  readonly otherRunId: RunId;
}
