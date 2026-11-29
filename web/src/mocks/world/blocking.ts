import { linkedTaskOf } from '@/lib/task';
import { world } from '@/mocks/world';

const stationsOf = (teamId: string, stationId: string) =>
  (world().lines[teamId] ?? []).find((line) =>
    line.stations.some((each) => each.id === stationId),
  )?.stations ?? [];

export const linkBlocks = (teamId: string): void => {
  const tasks = world().tasks[teamId] ?? [];
  const linked = (id: string) => {
    const found = tasks.find((each) => each.id === id);

    return found
      ? [linkedTaskOf(found, teamId, stationsOf(teamId, found.stationId))]
      : [];
  };

  world().tasks[teamId] = tasks.map((each) => ({
    ...each,
    blockedBy: each.blockedBy.flatMap((blocker) => linked(blocker.id)),
    blocks: tasks
      .filter((other) =>
        other.blockedBy.some((blocker) => blocker.id === each.id),
      )
      .flatMap((other) => linked(other.id)),
    related: each.related.flatMap((other) => linked(other.id)),
  }));
};

export const blockedBy = (
  teamId: string,
  taskId: string,
  blockerIds: readonly string[],
): void => {
  world().tasks[teamId] = (world().tasks[teamId] ?? []).map((each) =>
    each.id === taskId
      ? {
          ...each,
          stationId: 'station_backlog',
          progress: null,
          blockable: true,
          blockedBy: blockerIds.map((id) => ({
            id,
            title: null,
            teamId,
            station: null,
          })),
        }
      : each,
  );
  linkBlocks(teamId);
};

export const relatedTo = (
  teamId: string,
  taskId: string,
  otherIds: readonly string[],
): void => {
  world().tasks[teamId] = (world().tasks[teamId] ?? []).map((each) =>
    each.id === taskId
      ? {
          ...each,
          related: otherIds.map((id) => ({
            id,
            title: null,
            teamId,
            station: null,
          })),
        }
      : each,
  );
  linkBlocks(teamId);
};
