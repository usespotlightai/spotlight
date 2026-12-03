import { InvalidConfigChangeOutcomeError } from '@insights/domain/exceptions/invalid-config-change-outcome.error';
import { OUTCOME_WINDOWS } from '@insights/domain/value-objects/change-measure';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const CONFIG_CHANGE_OUTCOME_LIFECYCLE = lifecycle(
  {
    name: 'config change outcome',
    states: OUTCOME_WINDOWS,
    initial: ['collecting'],
    transitions: {
      close: { from: ['collecting'], to: 'closed' },
      supersede: { from: ['collecting'], to: 'superseded' },
    },
  },
  ({ event, from }) =>
    new InvalidConfigChangeOutcomeError(`cannot ${event} while ${from}`),
);
