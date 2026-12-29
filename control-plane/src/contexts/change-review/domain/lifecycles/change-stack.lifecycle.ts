import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const CHANGE_STACK_STATES = ['generating', 'ready', 'failed'] as const;

export type ChangeStackState = (typeof CHANGE_STACK_STATES)[number];

export const CHANGE_STACK_LIFECYCLE = lifecycle(
  {
    name: 'change stack',
    states: CHANGE_STACK_STATES,
    initial: ['generating'],
    transitions: {
      propose: { from: ['generating'], to: 'ready' },
      fail: { from: ['generating'], to: 'failed' },
      redraft: { from: ['ready'], to: 'ready' },
      generateAgain: { from: ['failed'], to: 'generating' },
    },
  },
  ({ from }) => InvalidChangeStackError.because(`is already ${from}`),
);
