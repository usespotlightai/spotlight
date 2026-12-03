import type { StationRunningReplaysResponseDto } from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { perWorld } from '@/mocks/world';

const NOTHING: StationRunningReplaysResponseDto = { search: null, checks: [] };

// A change test someone asked for at Implementation, and a replay check of a pull request there.
const seed = (): Record<string, StationRunningReplaysResponseDto> => ({
  station_implementation: {
    search: {
      searchId: 'search_haiku',
      trigger: 'request',
      state: 'seeding',
      startedAt: hoursAgo(1),
      requested: ['back-to-haiku-low'],
      spent: { amount: 3.44, currency: 'USD' },
      ceiling: { amount: 10, currency: 'USD' },
    },
    checks: [
      {
        checkId: 'check_prompt',
        pullRequest: 214,
        commit: null,
        startedAt: hoursAgo(0.5),
      },
    ],
  },
});

const running = perWorld((kind) => (kind === 'empty' ? {} : seed()));

export const stationRunningReplaysOf = (
  stationId: string,
): StationRunningReplaysResponseDto => running()[stationId] ?? NOTHING;
