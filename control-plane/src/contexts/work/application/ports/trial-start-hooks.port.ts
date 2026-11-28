import type {
  PlannedHookDto,
  ReplayHookDecision,
} from '@work/application/ports/lifecycle-hooks.port';

export const TRIAL_START_HOOKS = Symbol('TRIAL_START_HOOKS');

export type TrialStartDecision =
  | ReplayHookDecision
  | { readonly kind: 'retry'; readonly because: string };

export interface TrialStartHooksPort {
  before(
    runId: string,
    until: Date,
    planned: readonly PlannedHookDto[],
  ): Promise<TrialStartDecision>;
}
