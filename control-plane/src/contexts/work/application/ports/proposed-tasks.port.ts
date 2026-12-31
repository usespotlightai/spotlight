import type { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';

export const PROPOSED_TASKS = Symbol('PROPOSED_TASKS');

export interface ProposedTasksPort {
  // Whether the proposal already became a task, also when the proposal does not say so yet.
  hasTaskFrom(origin: ProposalOrigin): Promise<boolean>;
}
