import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// The runs a person had to correct, whatever their label says: a run accepted
// only after a send-back answered in the same run, a message asking for
// changes, a push over the agent's work or a revert still cost a correction.
export class CorrectedRuns {
  static readonly NONE = new CorrectedRuns(new Set());

  private constructor(private readonly runIds: ReadonlySet<string>) {}

  static of(corrections: readonly Correction[]): CorrectedRuns {
    return new CorrectedRuns(
      new Set(
        corrections
          .filter((each) => each.faultsItsRun)
          .map((each) => each.runId.value),
      ),
    );
  }

  // The runs a person's reply corrected.
  static byReply(corrections: readonly Correction[]): CorrectedRuns {
    return CorrectedRuns.of(corrections.filter((each) => each.correctsByReply));
  }

  get runs(): ReadonlySet<string> {
    return this.runIds;
  }

  has(runId: RunId): boolean {
    return this.runIds.has(runId.value);
  }

  with(other: CorrectedRuns): CorrectedRuns {
    return new CorrectedRuns(new Set([...this.runIds, ...other.runIds]));
  }
}
