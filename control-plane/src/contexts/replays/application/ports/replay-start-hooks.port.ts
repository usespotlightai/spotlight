import type { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const REPLAY_START_HOOKS = Symbol('REPLAY_START_HOOKS');

export type ReplayStartDecision =
  | {
      readonly kind: 'allowed';
      readonly sections: readonly {
        readonly hook: string;
        readonly text: string;
      }[];
      readonly skipped: readonly {
        readonly hook: string;
        readonly because: string;
      }[];
    }
  | { readonly kind: 'denied'; readonly reason: string }
  | { readonly kind: 'retry'; readonly because: string };

export interface ReplayStartHooksPort {
  before(
    run: RunId,
    until: Date,
    planned: ReplayedHooks,
  ): Promise<ReplayStartDecision>;
}
