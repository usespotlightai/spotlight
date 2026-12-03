import { InvalidInboundDeliveryTransitionError } from '@integrations/domain/exceptions/invalid-inbound-delivery-transition.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const INBOUND_DELIVERY_STATES = [
  'pending',
  'working',
  'done',
  'failed',
] as const;

export type InboundDeliveryState = (typeof INBOUND_DELIVERY_STATES)[number];

const REFUSED_TO = {
  claim: 'be claimed',
  complete: 'be worked',
  retry: 'fail',
  fail: 'fail',
  redeliver: 'be delivered again',
} as const;

export const INBOUND_DELIVERY_LIFECYCLE = lifecycle(
  {
    name: 'inbound delivery',
    states: INBOUND_DELIVERY_STATES,
    initial: ['pending'],
    transitions: {
      claim: { from: ['pending', 'working'], to: 'working' },
      complete: { from: ['working'], to: 'done' },
      retry: { from: ['working'], to: 'pending' },
      fail: { from: ['working'], to: 'failed' },
      redeliver: { from: ['failed'], to: 'pending' },
    },
  },
  ({ event, from }) =>
    new InvalidInboundDeliveryTransitionError(
      `cannot ${REFUSED_TO[event]} while ${from}`,
    ),
);
