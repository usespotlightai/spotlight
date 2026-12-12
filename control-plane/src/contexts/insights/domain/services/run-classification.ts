import {
  HumanLabel,
  type LabelEvidence,
} from '@insights/domain/value-objects/human-label.vo';
import type { RunDisposition } from '@insights/domain/value-objects/run-disposition';
import type { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import {
  leftWork,
  type RunEnding,
} from '@insights/domain/value-objects/run-ending';
import type { RunResolution } from '@insights/domain/value-objects/run-resolution';

export const effectiveEndingOf = (
  end: RunEnd,
  supersededAt: Date | null,
): RunEnding =>
  supersededAt !== null && end.ending !== 'cancelled'
    ? 'superseded'
    : end.ending;

export interface ClassifiedRun extends LabelEvidence {
  // The send-back that brought its work back had a cause outside the run (R11-P3-34).
  readonly sentBackOutside: boolean;
  // A correction faults the run's own work, by maintenance's correction rule: a person's push over it, a revert, a review comment or an agent's review count, as a send-back does.
  readonly corrected: boolean;
  readonly asked: boolean;
  readonly answered: boolean;
  readonly approvalAnswered: boolean;
  readonly passed: boolean;
}

const movesOn = (run: ClassifiedRun): boolean =>
  run.passed || run.decidingAction?.kind === 'started';

export const resolutionOf = (run: ClassifiedRun): RunResolution => {
  const label = HumanLabel.of(run);

  if (label && !label.passes) {
    return 'sent-back';
  }
  if (label && !(label.mergedOnly && movesOn(run))) {
    return 'accepted';
  }
  if (run.ending === 'failed') {
    return 'failed';
  }
  if (run.ending !== 'completed') {
    return 'other';
  }

  return movesOn(run) ? 'moved-on' : 'other';
};

// Accepted or handed on succeeded; sent back, held, or handed on and then back to its station failed, unless that send-back had a cause outside the run; a run that left work a correction faults failed; else null.
export const stationVerdictOf = (run: ClassifiedRun): boolean | null => {
  // A run that left no work, as one that failed, keeps no verdict, as measured runs and the canary read it.
  if (run.corrected && leftWork(run.ending)) {
    return false;
  }

  const label = HumanLabel.of(run);

  if (label) {
    return label.passes || run.sentBackOutside;
  }

  return resolutionOf(run) === 'moved-on'
    ? !run.followed || run.sentBackOutside
    : null;
};

export const dispositionOf = (run: ClassifiedRun): RunDisposition => {
  const label = HumanLabel.of(run);

  if (label) {
    return label.passes ? 'accepted' : 'sent-back';
  }
  if (run.ending === 'failed') {
    return 'failed';
  }

  return run.answered || run.asked || run.approvalAnswered ? 'asked' : 'other';
};
