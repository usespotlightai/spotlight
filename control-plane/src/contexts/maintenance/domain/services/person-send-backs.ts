import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { conflictsOnlyWithBase } from '@maintenance/domain/services/conflict-only';
import { makerOf } from '@maintenance/domain/value-objects/correction-source';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// The runs a person sent back for their own change: a person's correction faults the run for more than a conflict with its base. An agent's review is no person's, and one an outside cause explains, as an infrastructure stop or a moved base, faults nothing (R11-P1-76).
export const sentBackByPersonOf = (
  corrections: readonly (Pick<
    Correction,
    'source' | 'faultsItsRun' | 'classification'
  > & { readonly runId: RunId })[],
): ReadonlySet<string> =>
  new Set(
    corrections
      .filter(
        (each) =>
          makerOf(each.source) === 'person' &&
          each.faultsItsRun &&
          !conflictsOnlyWithBase(each),
      )
      .map((each) => each.runId.value),
  );
