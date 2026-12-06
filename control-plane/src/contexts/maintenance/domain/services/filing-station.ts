import { InvalidTaskEditError } from '@maintenance/domain/exceptions/invalid-task-edit.error';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import type { PatternFilingKind } from '@maintenance/domain/value-objects/pattern-route';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// How a task at a station can end in a pull request: the station opens it itself, a station it passes the task to does, or no station on its way can.
export const STATION_DELIVERIES = ['itself', 'passing-on', 'never'] as const;

export type StationDelivers = (typeof STATION_DELIVERIES)[number];

interface WorkStation {
  readonly id: StationId;
  readonly name: string;
  readonly delivers: StationDelivers;
}

// A maintenance task delivers its fix as a pull request: a station from which none can open never finishes one.
export const takesMaintenanceTasks = (
  station: Pick<WorkStation, 'delivers'> | null,
): boolean => station !== null && station.delivers !== 'never';

const ensureDelivers = <Station extends WorkStation>(
  station: Station,
): Station => {
  if (!takesMaintenanceTasks(station)) {
    throw new PatternNotRoutableError(
      `${station.name} can't open pull requests, nor can any station it hands to`,
    );
  }

  return station;
};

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

    return ensureDelivers(line.station);
  }

  const station = line.stations.find((each) => each.id.equals(chosen));

  if (!station) {
    throw new PatternNotRoutableError(
      'a maintenance task goes to a work station of its own line',
    );
  }

  return ensureDelivers(station);
};

export const ensureFilesTask = (filesTo: PatternFilingKind): void => {
  if (filesTo !== 'task') {
    throw new PatternNotRoutableError(
      'only a pattern whose cause is in the code goes to a task',
    );
  }
};

export const ensureTaskChangeFits = (
  filesTo: PatternFilingKind,
  changed: boolean,
): void => {
  if (changed && filesTo !== 'task') {
    throw new PatternNotRoutableError(
      'only a task can be changed before it is filed',
    );
  }
};

export const ensureTaskTextGiven = (edit: {
  readonly title: string | null;
  readonly description: string | null;
}): void => {
  if (edit.title?.trim() === '') {
    throw new InvalidTaskEditError('needs a title that is not blank');
  }

  if (edit.description?.trim() === '') {
    throw new InvalidTaskEditError('needs a description that is not blank');
  }
};
