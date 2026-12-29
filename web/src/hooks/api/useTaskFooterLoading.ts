import { useLines } from '@/hooks/api/useLines';
import { useTaskPullRequests } from '@/hooks/api/useTaskPullRequests';
import { useTaskRuns } from '@/hooks/api/useTaskRuns';
import { useTask } from '@/hooks/api/useTasks';
import { nonEmpty } from '@/lib/non-empty';
import { loading, type Loadable } from '@/lib/query';

const stillLoading = (query: Loadable & { isPaused: boolean }): boolean =>
  loading(query) && !query.isPaused;

export function useTaskFooterLoading(
  teamId: string | undefined,
  taskId: string | null | undefined,
  runStationId?: string | null,
): boolean {
  const known = nonEmpty(teamId) && nonEmpty(taskId) ? taskId : undefined;
  const task = useTask(teamId, known);
  const lines = useLines(teamId);
  const pullRequests = useTaskPullRequests(teamId, known);
  const movedOn =
    Boolean(runStationId) &&
    task.data !== undefined &&
    task.data.stationId !== runStationId;
  const taskRuns = useTaskRuns(teamId, movedOn ? known : undefined);

  if (known === undefined) {
    return false;
  }

  return (
    stillLoading(task) ||
    stillLoading(lines) ||
    stillLoading(pullRequests) ||
    (movedOn && stillLoading(taskRuns))
  );
}
