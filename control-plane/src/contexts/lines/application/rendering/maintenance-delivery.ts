import type { Station } from '@lines/domain/entities/station.entity';
import {
  type ChangeDelivery,
  changeDeliveryOf,
} from '@lines/domain/services/change-delivery';
import type { LineMaintenance } from '@lines/domain/services/maintenance-station';

type DeliversChange = 'itself' | 'passing-on' | 'never';

export interface StationDelivery {
  readonly station: Station;
  readonly delivers: DeliversChange;
  // What a person filing a maintenance task at this station should know, or null when it opens pull requests itself.
  readonly note: string | null;
}

const DELIVERS: Record<ChangeDelivery['kind'], DeliversChange> = {
  opens: 'itself',
  'passes-on': 'passing-on',
  never: 'never',
};

const noteOf = (station: Station, delivery: ChangeDelivery): string | null => {
  const name = station.name.value;

  switch (delivery.kind) {
    case 'opens':
      return null;
    case 'passes-on':
      return `${name} cannot open a pull request itself. Its maintenance tasks reach ${delivery.opener.name.value}, which can, only when its agent passes them on, so its prompt has to let it take on any fix: a narrow prompt refuses them.`;
    case 'never':
      return `${name} cannot open a pull request, and no station it passes to can, so a maintenance task there can never deliver its fix.`;
  }
};

export const stationDeliveriesOf = (
  stations: readonly Station[],
): readonly StationDelivery[] =>
  stations
    .filter((each) => each.kind === 'work')
    .map((station) => {
      const delivery = changeDeliveryOf(stations, station);

      return {
        station,
        delivers: DELIVERS[delivery.kind],
        note: noteOf(station, delivery),
      };
    });

// What a person should know about the station that takes the line's maintenance tasks, or null when it opens pull requests itself.
export const maintenanceWarningOf = (
  stations: readonly Station[],
  maintenance: LineMaintenance,
): string | null => {
  const { station: key, delivery } = maintenance;
  const station = key && stations.find((each) => each.key.equals(key));

  if (!station || !delivery) {
    return null;
  }

  const note = noteOf(station, delivery);
  const instead =
    delivery.kind === 'never'
      ? ' Name a station that opens pull requests as maintenance.station, or turn maintenance off.'
      : '';

  return note === null
    ? null
    : `Maintenance tasks go to ${station.name.value}. ${note}${instead}`;
};

// A station from which no pull request can open is a fault of the config; one that passes its tasks on is a usual layout, worth a note where the station is chosen but not a warning on every apply.
export const deliversOf = (
  maintenance: LineMaintenance,
): DeliversChange | null =>
  maintenance.delivery && DELIVERS[maintenance.delivery.kind];

/**
 * The warning a Terraform apply shows at maintenance.station, or null when the station opens pull requests itself.
 * A station that hands its tasks on gets a short heads-up: the line is valid, but its prompt decides whether the fix
 * ever reaches the station that opens the pull request.
 */
export const applyWarningOf = (
  stations: readonly Station[],
  maintenance: LineMaintenance,
): string | null => {
  const { station: key, delivery } = maintenance;
  const station = key && stations.find((each) => each.key.equals(key));

  if (!station || delivery?.kind !== 'passes-on') {
    return delivery?.kind === 'never'
      ? maintenanceWarningOf(stations, maintenance)
      : null;
  }

  const name = station.name.value;

  return `Heads-up, not an error: ${name} has no pull-request tool, so its maintenance fixes reach a pull request only if its agent hands them to ${delivery.opener.name.value}. Check that ${name}'s prompt takes on any fix.`;
};
