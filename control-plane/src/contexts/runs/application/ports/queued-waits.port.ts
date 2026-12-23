import type { RunWaitFact } from '@runs/application/ports/run-facts.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const QUEUED_WAITS = Symbol('QUEUED_WAITS');

export interface QueuedWaitsPort {
  /** Why the queued ones of these runs wait, read without the specs and evidence of the runs, for a page that polls. */
  waitsOf(runIds: readonly RunId[]): Promise<readonly RunWaitFact[]>;
}
