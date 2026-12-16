import { world } from '@/mocks/world';

export const withPullRequests = (
  teamId: string,
  taskId: string,
  urls: readonly string[],
): void => {
  world().tasks[teamId] = (world().tasks[teamId] ?? []).map((each) =>
    each.id === taskId ? { ...each, pullRequests: [...urls] } : each,
  );
};
