import { InvalidNetworkCallTransitionError } from '@runs/domain/exceptions/invalid-network-call-transition.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const NETWORK_CALL_STATES = [
  'waiting',
  'claimed',
  'answered',
  'expired',
  'cancelled',
] as const;

export type NetworkCallState = (typeof NETWORK_CALL_STATES)[number];

export const NETWORK_CALL_LIFECYCLE = lifecycle(
  {
    name: 'network call',
    states: NETWORK_CALL_STATES,
    initial: ['waiting'],
    transitions: {
      claim: { from: ['waiting'], to: 'claimed' },
      answer: { from: ['claimed'], to: 'answered' },
      expire: { from: ['waiting', 'claimed'], to: 'expired' },
      cancel: { from: ['waiting', 'claimed'], to: 'cancelled' },
    },
  },
  ({ event, from }) =>
    new InvalidNetworkCallTransitionError(
      `A ${from} network call cannot ${event}.`,
    ),
);
