import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

const CHANGE_STACK_REDRAFT_STATES = ['idle', 'redrafting'] as const;

export type ChangeStackRedraftState =
  (typeof CHANGE_STACK_REDRAFT_STATES)[number];

export const CHANGE_STACK_REDRAFT_LIFECYCLE = lifecycle(
  {
    name: 'change stack redraft',
    states: CHANGE_STACK_REDRAFT_STATES,
    initial: ['idle'],
    transitions: {
      request: { from: ['idle'], to: 'redrafting' },
      finish: { from: ['redrafting'], to: 'idle' },
      stop: { from: ['redrafting'], to: 'idle' },
    },
  },
  () => InvalidChangeStackError.because('is not being redrafted'),
);

export type ChangeStackRedraftEvent =
  keyof typeof CHANGE_STACK_REDRAFT_LIFECYCLE.transitions;
