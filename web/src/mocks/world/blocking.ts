import { world } from '@/mocks/world';

export const linkBlocks = (teamId: string): void => {
  const tasks = world().tasks[teamId] ?? [];
  world().tasks[teamId] = tasks.map((each) => ({
    ...each,
    blocks: tasks
      .filter((other) =>
        other.blockedBy.some((blocker) => blocker.id === each.id),
      )
      .map((other) => ({ id: other.id, title: other.title, teamId })),
  }));
};

export const blockedBy = (
  teamId: string,
  taskId: string,
  blockerIds: readonly string[],
): void => {
  const tasks = world().tasks[teamId] ?? [];
  const blockers = tasks.filter((each) => blockerIds.includes(each.id));
  world().tasks[teamId] = tasks.map((each) =>
    each.id === taskId
      ? {
          ...each,
          stationId: 'station_backlog',
          progress: null,
          blockable: true,
          blockedBy: blockers.map(({ id, title }) => ({ id, title, teamId })),
        }
      : each,
  );
  linkBlocks(teamId);
};
