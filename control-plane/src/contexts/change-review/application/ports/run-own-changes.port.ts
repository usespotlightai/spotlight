import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const RUN_OWN_CHANGES = Symbol('RUN_OWN_CHANGES');

export interface RunOwnChangesPort {
  /** The runs among these known to have made a change of their own: left a checkout other than the commit they began on. */
  changedAmong(runs: readonly RunId[]): Promise<ReadonlySet<string>>;
}
