import { InvalidStackCheckError } from '@change-review/domain/exceptions/invalid-stack-check.error';
import { STACK_CHECK_STATUSES } from '@change-review/domain/value-objects/stack-check.vo';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const STACK_CHECK_LIFECYCLE = lifecycle(
  {
    name: 'change stack check',
    states: STACK_CHECK_STATUSES,
    initial: ['waiting'],
    transitions: {
      check: { from: ['waiting'], to: 'checked' },
      skip: { from: ['waiting'], to: 'skipped' },
      expire: { from: ['waiting'], to: 'skipped' },
      failLayers: { from: ['waiting'], to: 'redrafting' },
      takeRedraft: { from: ['redrafting'], to: 'waiting' },
      retainLayers: { from: ['redrafting'], to: 'checked' },
    },
  },
  ({ event, from }) =>
    new InvalidStackCheckError(`cannot ${event} while it is ${from}`),
);

export type StackCheckEvent = keyof typeof STACK_CHECK_LIFECYCLE.transitions;
