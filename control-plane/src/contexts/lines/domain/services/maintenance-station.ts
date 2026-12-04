import type { Station } from '@lines/domain/entities/station.entity';
import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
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
}

export const lineMaintenanceOf = (
  stations: readonly Station[],
  written: MaintenancePolicy | null,
  fileByDefault: MaintenanceFiling = FILE_BY_DEFAULT,
): LineMaintenance => {
  const working = stations.filter((each) => each.kind === 'work');
  const only = working.length === 1 ? (working[0]?.key ?? null) : null;

  if (written) {
    return {
      policy: written,
      station: written.station ?? only,
      needsStation: false,
    };
  }

  return {
    policy: MaintenancePolicy.unwritten(only !== null, fileByDefault),
    station: only,
    needsStation: working.length > 1,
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
