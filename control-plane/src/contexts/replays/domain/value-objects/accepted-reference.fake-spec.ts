import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const acceptedOf = (
  run: RunId,
  stacks: readonly string[] = [],
): AcceptedReference =>
  AcceptedReference.of({ run: RunId.of(`accepted_${run.value}`), stacks });

export const referenced = <T extends { readonly runId: RunId }>(changes: {
  readonly add: readonly T[];
  readonly remove: readonly RunId[];
}): {
  readonly add: readonly T[];
  readonly remove: readonly RunId[];
  readonly references: ReadonlyMap<string, AcceptedReference>;
} => ({
  ...changes,
  references: new Map(
    changes.add.map((each) => [each.runId.value, acceptedOf(each.runId)]),
  ),
});
