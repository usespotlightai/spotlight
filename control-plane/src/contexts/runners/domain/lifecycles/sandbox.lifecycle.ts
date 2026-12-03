import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const SANDBOX_STATES = ['open', 'draining', 'gone'] as const;

export type SandboxState = (typeof SANDBOX_STATES)[number];

export type LiveSandboxState = Exclude<SandboxState, 'gone'>;

export const LIVE_SANDBOX_STATES: readonly LiveSandboxState[] = [
  'open',
  'draining',
];

export const SANDBOX_LIFECYCLE = lifecycle(
  {
    name: 'sandbox',
    states: SANDBOX_STATES,
    initial: ['open'],
    transitions: {
      drain: { from: ['open'], to: 'draining' },
      lose: { from: ['open', 'draining'], to: 'gone' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('sandbox', `cannot ${event} while ${from}`),
);
