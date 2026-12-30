import { lifecycle } from '@shared-kernel/domain/lifecycle';
import { InvalidGoalTransitionError } from '@work/domain/exceptions/invalid-goal-transition.error';

export const GOAL_STATES = [
  'proposed',
  'active',
  'achieved',
  'stopped',
  'dismissed',
] as const;

export type GoalState = (typeof GOAL_STATES)[number];

type GoalEvent = 'approve' | 'dismiss' | 'achieve' | 'stop' | 'reopen';

const BECOMING: Record<GoalEvent, string> = {
  approve: 'approved',
  dismiss: 'dismissed',
  achieve: 'achieved',
  stop: 'stopped',
  reopen: 'reopened',
};

export const GOAL_LIFECYCLE = lifecycle(
  {
    name: 'goal',
    states: GOAL_STATES,
    initial: ['proposed'],
    transitions: {
      approve: { from: ['proposed'], to: 'active' },
      dismiss: { from: ['proposed'], to: 'dismissed' },
      achieve: { from: ['active'], to: 'achieved' },
      stop: { from: ['active'], to: 'stopped' },
      reopen: { from: ['achieved', 'stopped'], to: 'active' },
    },
  },
  ({ event, from }) =>
    new InvalidGoalTransitionError(
      `Goal is ${from}. It cannot be ${BECOMING[event]}.`,
    ),
);
