import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import {
  SEARCH_STATES,
  type SearchState,
} from '@replays/domain/value-objects/search-state';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const SEARCH_LIFECYCLE = lifecycle(
  {
    name: 'search',
    states: SEARCH_STATES,
    initial: ['seeding'],
    transitions: {
      search: { from: ['seeding'], to: 'searching' },
      holdOut: { from: ['searching'], to: 'holding-out' },
      wait: { from: ['holding-out'], to: 'waiting' },
      gate: { from: ['waiting'], to: 'holding-out' },
      finish: {
        from: ['searching', 'holding-out', 'waiting'],
        to: 'finished',
      },
      stop: {
        from: ['seeding', 'searching', 'holding-out', 'waiting'],
        to: 'stopped',
      },
    },
  },
  ({ event, from }) => new InvalidSearchError(`cannot ${event} while ${from}`),
);

export type SearchEndEvent = 'finish' | 'stop';

const STILL_SEARCHING_STATES: readonly SearchState[] = ['seeding', 'searching'];

export const isStillSearching = (state: SearchState): boolean =>
  STILL_SEARCHING_STATES.includes(state);
