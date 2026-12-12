import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import type { CanaryPass } from '@replays/domain/value-objects/canary-state';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { StationChange } from '@replays/domain/value-objects/station-changes.vo';
import { provedUnused } from '@replays/domain/value-objects/unused-part';

// Whether a canary of the change could run and decide within the line's window at the station's volume.
export type CanaryOutlook =
  | { readonly kind: 'off' }
  | {
      readonly kind: 'decidable';
      readonly days: number;
      readonly onPass: CanaryPass;
    }
  | {
      readonly kind: 'undecidable';
      readonly days: number | null;
      readonly onPass: CanaryPass;
    };

export interface ProposedChange {
  readonly aim: PatternAim | null;
  readonly changes: readonly StationChange[];
  readonly proof: CandidateProof | null;
  // The hiding checks left the change to a person.
  readonly needsAPerson: boolean;
}

// A low-risk change: it only removes skills its pattern proves no run used, and gate (b) bounded its loss on the control tasks.
const removesOnlyUnused = ({
  aim,
  changes,
  ...change
}: ProposedChange): boolean =>
  aim?.provesOnCanary === true &&
  changes.length > 0 &&
  changes.every(
    (each) =>
      each.kind === 'removed' && provedUnused(aim.unused, each.part, each.name),
  ) &&
  change.proof?.control.verdict === 'held' &&
  !change.needsAPerson;

export const canaryRouteOf = (
  outlook: CanaryOutlook,
  change: ProposedChange,
): CanaryRoute => {
  if (outlook.kind === 'off') {
    return { kind: 'person', because: 'canary-off', days: null };
  }
  if (outlook.kind === 'decidable') {
    return { kind: 'canary', days: outlook.days };
  }

  return removesOnlyUnused(change)
    ? { kind: 'unused-removal', days: outlook.days, onPass: outlook.onPass }
    : { kind: 'person', because: 'undecidable', days: outlook.days };
};
