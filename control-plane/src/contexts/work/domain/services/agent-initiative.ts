import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { UnattendedLimit } from '@work/domain/value-objects/unattended-limit';

// After this many tasks of its own that nobody touched, an agent asks again.
export const UNTOUCHED_AT_MOST = 10;

export interface TaskPolicy {
  readonly lineIds: readonly LineId[];
  readonly file: 'propose' | 'automatic';
  readonly maxOpen: number;
}

export type InitiativeRefusal =
  | UnattendedLimit
  | 'only-proposes'
  | 'other-line'
  | 'enough-open'
  | 'nobody-responds';

// Whether an agent may start a task that nobody asked for. What it may not start, it proposes.
export const AgentInitiative = {
  refusal(
    policy: TaskPolicy,
    line: LineId,
    own: { readonly open: number; readonly untouchedInARow: number },
  ): InitiativeRefusal | null {
    if (policy.file !== 'automatic') {
      return 'only-proposes';
    }

    if (!policy.lineIds.some((each) => each.equals(line))) {
      return 'other-line';
    }

    if (own.open >= policy.maxOpen) {
      return 'enough-open';
    }

    return own.untouchedInARow >= UNTOUCHED_AT_MOST ? 'nobody-responds' : null;
  },
};
