import {
  DECISION_SET_LIFECYCLE,
  type DecisionStatusValue,
} from '@change-review/domain/lifecycles/decision-set.lifecycle';
import type { DecisionMerge } from '@change-review/domain/value-objects/decision-merge.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export class DecisionStatus {
  private constructor(readonly merges: readonly DecisionMerge[]) {}

  static proposed(): DecisionStatus {
    return new DecisionStatus([]);
  }

  static rehydrate(input: {
    state: DecisionStatusValue;
    merges: readonly DecisionMerge[];
  }): DecisionStatus {
    if ((input.state === 'merged') !== input.merges.length > 0) {
      throw new InconsistentStateError(
        'decision set',
        'is merged without a merge commit, or has a merge while proposed',
      );
    }

    const merges = [...input.merges].sort(
      (a, b) => a.at.getTime() - b.at.getTime(),
    );

    if (
      merges.some((each, index) =>
        merges
          .slice(0, index)
          .some((earlier) => earlier.repository.equals(each.repository)),
      )
    ) {
      throw new InconsistentStateError(
        'decision set',
        'merged twice into the same repository',
      );
    }

    return new DecisionStatus(merges);
  }

  get state(): DecisionStatusValue {
    return this.merges.length > 0 ? 'merged' : 'proposed';
  }

  get isMerged(): boolean {
    return this.merges.length > 0;
  }

  mergeIn(repository: Repository): DecisionMerge | null {
    return (
      this.merges.find((each) => each.repository.equals(repository)) ?? null
    );
  }

  merged(merge: DecisionMerge): DecisionStatus {
    const to = DECISION_SET_LIFECYCLE.next('merge', this.state);

    if (this.mergeIn(merge.repository)) {
      return this;
    }

    const next = new DecisionStatus([...this.merges, merge]);

    DECISION_SET_LIFECYCLE.arrived('merge', to, next.state);

    return next;
  }
}
