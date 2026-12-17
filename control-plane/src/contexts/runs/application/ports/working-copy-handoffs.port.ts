import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const WORKING_COPY_HANDOFFS = Symbol('WORKING_COPY_HANDOFFS');

export interface WorkingCopyHandoffsPort {
  /** The run that last left the working copy the run began on, kept for later runs; null where none did or it is unknown. */
  leftWorkingCopyOf(runId: RunId): Promise<RunId | null>;
}
