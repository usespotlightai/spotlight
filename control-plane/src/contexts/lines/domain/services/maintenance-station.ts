import type { Station } from '@lines/domain/entities/station.entity';
import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
import {
  type ChangeDelivery,
  changeDeliveryOf,
  opensPullRequests,
} from '@lines/domain/services/change-delivery';
import {
  FILE_BY_DEFAULT,
  type MaintenanceFiling,
  MaintenancePolicy,
} from '@lines/domain/value-objects/maintenance-policy.vo';
import type { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';

export interface LineMaintenance {
  readonly policy: MaintenancePolicy;
  readonly station: StationKey | null;
  readonly needsStation: boolean;
  // How the maintenance station's tasks can end in a pull request; null while maintenance is off or has no station.
  readonly delivery: ChangeDelivery | null;
}

const workingOf = (stations: readonly Station[]): readonly Station[] =>
  stations.filter((each) => each.kind === 'work');

const deliveryAt = (
  stations: readonly Station[],
  key: StationKey | null,
): ChangeDelivery | null => {
  const at = key && stations.find((each) => each.key.equals(key));

  return at ? changeDeliveryOf(stations, at) : null;
};

export const lineMaintenanceOf = (
  stations: readonly Station[],
  written: MaintenancePolicy | null,
  fileByDefault: MaintenanceFiling = FILE_BY_DEFAULT,
): LineMaintenance => {
  const working = workingOf(stations);
  const only = working.length === 1 ? (working[0]?.key ?? null) : null;
  const policy =
    written ?? MaintenancePolicy.unwritten(only !== null, fileByDefault);
  const station = written ? (written.station ?? only) : only;

  return {
    policy,
    station,
    needsStation: !written && working.length > 1,
    delivery: policy.enabled ? deliveryAt(stations, station) : null,
  };
};

export const maintenanceProblem = (
  stations: readonly Station[],
  policy: MaintenancePolicy | null,
): InvalidMaintenancePolicyError | null => {
  if (!policy) {
    return null;
  }

  const working = stations.filter((each) => each.kind === 'work');
  const named = policy.station;

  if (named) {
    return working.some((each) => each.key.equals(named))
      ? null
      : new InvalidMaintenancePolicyError(
          'station',
          `names ${named.value}, which is not a work station of the line`,
        );
  }

  return policy.enabled && working.length > 1
    ? new InvalidMaintenancePolicyError(
        'station',
        'must name the station for maintenance tasks on a line with more than one work station',
      )
    : null;
};

/**
 * A maintenance task exists to deliver a fix as a pull request. A line whose config turns maintenance on at a station
 * from which no pull request can ever open is refused, naming the station and what would fix it. A line already stored
 * that way is not refused for an unrelated change: it keeps the warning its view gives until the station changes.
 */
export const undeliverableMaintenance = (
  stations: readonly Station[],
  policy: MaintenancePolicy | null,
  before: {
    readonly stations: readonly Station[];
    readonly policy: MaintenancePolicy | null;
  } | null,
): InvalidMaintenancePolicyError | null => {
  if (!policy?.enabled) {
    return null;
  }

  const { station, delivery } = lineMaintenanceOf(stations, policy);

  if (!station || delivery?.kind !== 'never') {
    return null;
  }

  const earlier = before && lineMaintenanceOf(before.stations, before.policy);

  if (earlier?.delivery?.kind === 'never' && earlier.station?.equals(station)) {
    return null;
  }

  const name =
    stations.find((each) => each.key.equals(station))?.name.value ??
    station.value;
  const openers = workingOf(stations)
    .filter(opensPullRequests)
    .map((each) => each.name.value);
  const instead =
    openers.length > 0
      ? `Name a station that opens pull requests (${openers.join(', ')}), or give ${name} the pull-request tool or a route to a station that has it`
      : `No station of the line has the pull-request tool: give one to ${name} or to a station it passes to, or turn maintenance off`;

  return new InvalidMaintenancePolicyError(
    'station',
    `${policy.station ? 'names' : 'falls to'} ${name}, which cannot deliver a fix: neither it nor any station it passes to has the pull-request tool, so its maintenance tasks could never open a pull request. ${instead}`,
  );
};
