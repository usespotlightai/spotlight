import type {
  StationResponseDto,
  TaskHandMoveResponseDto,
  TaskResponseDto,
} from '@/lib/api';
import { world } from '@/mocks/world';

const sendsBack = (
  task: TaskResponseDto,
  stations: readonly StationResponseDto[],
  from: StationResponseDto,
  to: StationResponseDto,
): boolean =>
  task.finished &&
  from.kind === 'work' &&
  to.kind === 'work' &&
  stations.indexOf(to) < stations.indexOf(from);

const denialOf = (
  task: TaskResponseDto,
  from: StationResponseDto,
  to: StationResponseDto,
): TaskHandMoveResponseDto['denial'] => {
  if (from.id === to.id) {
    return null;
  }
  if (task.hold && !task.hold.viewerEnds) {
    return 'on-hold';
  }
  if (from.kind === 'completed') {
    return 'out-of-completed';
  }
  if (
    task.awaitingReview !== null &&
    task.hold === null &&
    to.harness !== null &&
    from.passesTo.includes(to.id)
  ) {
    return null;
  }

  const starts = from.kind === 'backlog' && to.kind === 'work';
  const parks = from.kind === 'work' && to.kind === 'backlog';

  return starts || parks || to.kind === 'completed' || reroutes(task, from, to)
    ? null
    : 'between-work-stations';
};

// A person may move a maintenance task to any work station that runs an agent.
const reroutes = (
  task: TaskResponseDto,
  from: StationResponseDto,
  to: StationResponseDto,
): boolean =>
  task.origin === 'maintenance' &&
  from.kind === 'work' &&
  to.kind === 'work' &&
  from.id !== to.id &&
  to.harness !== null;

export const withHandMoves = (
  teamId: string,
  task: TaskResponseDto,
): TaskResponseDto => {
  const stations =
    (world().lines[teamId] ?? []).find((line) =>
      line.stations.some((each) => each.id === task.stationId),
    )?.stations ?? [];
  const from = stations.find((each) => each.id === task.stationId);

  return {
    ...task,
    handMoves: from
      ? stations.map((to, at) => {
          const back = sendsBack(task, stations, from, to);
          const denial = back ? null : denialOf(task, from, to);

          return {
            stationId: to.id,
            denial,
            skips:
              denial === null && from.kind === 'backlog' && to.kind === 'work'
                ? stations
                    .slice(0, at)
                    .filter((each) => each.kind === 'work')
                    .map((each) => each.id)
                : [],
            sendsBack: back,
            reroutes: denial === null && !back && reroutes(task, from, to),
          };
        })
      : [],
  };
};
