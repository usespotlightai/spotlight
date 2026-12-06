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
      return `${name} can't open pull requests; its fixes reach one only through ${delivery.opener.name.value}.`;
    case 'never':
      return `${name} can't open pull requests, nor can any station it hands to.`;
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

  return station && delivery ? noteOf(station, delivery) : null;
};

// How the maintenance station's tasks reach a pull request, so that a page tells a fault of the config (never) from a usual layout (passing-on); both carry the warning above.
export const deliversOf = (
  maintenance: LineMaintenance,
): DeliversChange | null =>
  maintenance.delivery && DELIVERS[maintenance.delivery.kind];
