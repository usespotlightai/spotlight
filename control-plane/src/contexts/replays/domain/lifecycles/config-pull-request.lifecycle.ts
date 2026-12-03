import { CONFIG_PULL_REQUEST_STATES } from '@replays/domain/value-objects/config-pull-request-state';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const CONFIG_PULL_REQUEST_LIFECYCLE = lifecycle(
  {
    name: 'config pull request',
    states: CONFIG_PULL_REQUEST_STATES,
    initial: ['opening', 'failed'],
    transitions: {
      open: { from: ['opening', 'blocked'], to: 'opened' },
      fail: { from: ['opening', 'blocked'], to: 'failed' },
      block: { from: ['opening', 'blocked'], to: 'blocked' },
      closeAsStale: { from: ['opened'], to: 'closing' },
      closeAfterCanary: { from: ['opened'], to: 'closing' },
      close: { from: ['closing'], to: 'closed' },
      giveUpClosing: { from: ['closing'], to: 'closed' },
      closeOnHost: { from: ['opened', 'closing'], to: 'closed' },
      mergeOnHost: { from: ['opened', 'closing', 'closed'], to: 'merged' },
      reopen: { from: ['closed'], to: 'opened' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'config pull request',
      `cannot ${event} while ${from}`,
    ),
);

export type ConfigPullRequestEvent =
  keyof typeof CONFIG_PULL_REQUEST_LIFECYCLE.transitions;

export type ConfigPullRequestEndEvent = Extract<
  ConfigPullRequestEvent,
  'close' | 'giveUpClosing' | 'closeOnHost' | 'mergeOnHost'
>;
