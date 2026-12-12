import type { RunStop } from '@insights/application/ports/run-endings.port';
import type { RunEnding } from '@insights/domain/value-objects/run-ending';
import { runEndingCauseOf } from '@runs/application/contracts/run-failure.contract';

// Why a run that ended so stopped, as Runs says; null for a run that did not stop.
export const runStopOf = (end: {
  readonly ending: RunEnding;
  readonly failure: string | null;
}): RunStop | null =>
  runEndingCauseOf({
    cancelled: end.ending === 'cancelled',
    failure: end.failure,
  });
