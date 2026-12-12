import type { ReplaySetResponseDto } from '@/lib/api';
import { daysAgo } from '@/mocks/clock';
import { perWorld } from '@/mocks/world';

const entryOf = (run: string, title: string, days: number) => ({
  runId: run,
  taskId: `task_of_${run}`,
  title,
  endedAt: daysAgo(days),
  addedAt: daysAgo(days),
});

const seed = (): Record<string, ReplaySetResponseDto> => ({
  station_implementation: {
    setId: 'set_implementation',
    stationId: 'station_implementation',
    entries: [
      entryOf('run_set_retry', 'Retry failed webhook deliveries', 2),
      entryOf('run_set_pager', 'Page the on-call when the queue backs up', 5),
      entryOf('run_set_bundle', 'Split the lab bundle into parts', 40),
    ],
    dropped: [],
    stationGone: false,
    refreshRetryAt: null,
  },
});

const sets = perWorld((kind) => (kind === 'empty' ? {} : seed()));

export const replaySetOf = (stationId: string): ReplaySetResponseDto | null =>
  sets()[stationId] ?? null;

export const dropReplaySetEntry = (
  stationId: string,
  runId: string,
): ReplaySetResponseDto | null => {
  const set = replaySetOf(stationId);

  if (!set?.entries.some((each) => each.runId === runId)) {
    return null;
  }

  const dropped: ReplaySetResponseDto = {
    ...set,
    entries: set.entries.filter((each) => each.runId !== runId),
    dropped: [...set.dropped, { runId, droppedAt: new Date().toISOString() }],
  };

  sets()[stationId] = dropped;

  return dropped;
};
