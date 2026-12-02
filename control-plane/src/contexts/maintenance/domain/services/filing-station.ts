import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import type { PatternRouteKind } from '@maintenance/domain/value-objects/pattern-route';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

interface WorkStation {
  readonly id: StationId;
}

export const filingStationOf = <Station extends WorkStation>(
  line: {
    readonly station: Station | null;
    readonly stations: readonly Station[];
  },
  chosen: StationId | null,
): Station => {
  if (chosen === null) {
    if (!line.station) {
      throw new PatternNotRoutableError(
        'the line has no work station to file it at',
      );
    }

    return line.station;
  }

  const station = line.stations.find((each) => each.id.equals(chosen));

  if (!station) {
    throw new PatternNotRoutableError(
      'a maintenance task goes to a work station of its own line',
    );
  }

  return station;
};

export const ensureFilesTask = (filesTo: PatternRouteKind): void => {
  if (filesTo !== 'task') {
    throw new PatternNotRoutableError(
      'only a pattern whose cause is in the code goes to a task',
    );
  }
};

export const ensureTaskChangeFits = (
  filesTo: PatternRouteKind,
  changed: boolean,
): void => {
  if (changed && filesTo !== 'task') {
    throw new PatternNotRoutableError(
      'only a task can be changed before it is filed',
    );
  }
};
