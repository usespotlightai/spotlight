import type { SendBackCause } from '@insights/domain/value-objects/send-back-cause';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const SEND_BACK_CAUSES = Symbol('INSIGHTS_SEND_BACK_CAUSES');

export type SendBackCauseDto = SendBackCause;

// Why the send-back that brought a run's work back was no failure of the run, for the runs it was not; maintenance owns corrections and their causes, and provides this port.
export interface SendBackCausesPort {
  outsideAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, SendBackCauseDto>>;

  // When a correction first faulted each run's own work, for the runs one does: a person's send-back, hold, push over its work, revert or review, or an agent's review, as maintenance's correction rule reads it.
  faultedAmong(runs: readonly RunId[]): Promise<ReadonlyMap<string, Date>>;
}
