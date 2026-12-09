import type { Station } from '@lines/domain/entities/station.entity';
import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
import {
  type ChangeDelivery,
  changeDeliveryOf,
} from '@lines/domain/services/change-delivery';
import {
  FILE_BY_DEFAULT,
  type MaintenanceFiling,
  MaintenancePolicy,
} from '@lines/domain/value-objects/maintenance-policy.vo';
import type { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';

export interface LineMaintenance {
  readonly policy: MaintenancePolicy;
  // Where maintenance tasks go; station patterns go to a search of their own station whatever it is (R11 F13).
  readonly station: StationKey | null;
  // Maintenance is on, but a code fix can't be filed by itself until the line names a station among several.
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

// Maintenance is on at every work station unless the line's block turns it off; the block's station narrows where tasks go (R11 F13).
export const lineMaintenanceOf = (
  stations: readonly Station[],
  written: MaintenancePolicy | null,
  fileByDefault: MaintenanceFiling = FILE_BY_DEFAULT,
): LineMaintenance => {
  const working = workingOf(stations);
  const only = working.length === 1 ? (working[0]?.key ?? null) : null;
  const policy =
    written ?? MaintenancePolicy.unwritten(working.length > 0, fileByDefault);
  const station = written?.station ?? only;

  return {
    policy,
    station,
    needsStation: policy.enabled && station === null && working.length > 1,
    delivery: policy.enabled ? deliveryAt(stations, station) : null,
  };
};

export const maintenanceProblem = (
  stations: readonly Station[],
  policy: MaintenancePolicy | null,
): InvalidMaintenancePolicyError | null => {
  const named = policy?.station;

  return !named || workingOf(stations).some((each) => each.key.equals(named))
    ? null
    : new InvalidMaintenancePolicyError(
        'station',
        `names ${named.value}, which is not a work station of the line`,
      );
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

  return new InvalidMaintenancePolicyError(
    'station',
    `${policy.station ? 'names' : 'falls to'} ${name}, which can't open pull requests, nor can any station it hands to`,
  );
};
