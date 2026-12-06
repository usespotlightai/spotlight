import {
  maintenanceWarningOf,
  stationDeliveriesOf,
} from '@lines/application/rendering/maintenance-delivery';
import {
  Station,
  type StationKind,
} from '@lines/domain/entities/station.entity';
import { lineMaintenanceOf } from '@lines/domain/services/maintenance-station';
import { MaintenancePolicy } from '@lines/domain/value-objects/maintenance-policy.vo';
import { StationColor } from '@lines/domain/value-objects/station-color.vo';
import { StationRoutes } from '@lines/domain/value-objects/station-routes.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { describe, expect, it } from 'vitest';

const station = (
  key: string,
  name: string,
  position: number,
  over: { kind?: StationKind; passesTo?: string[]; tools?: string[] } = {},
) =>
  Station.of({
    id: StationId.of(key),
    key: StationKey.of(key),
    name: StationName.of(name),
    position,
    color: StationColor.of('#a3a8b0'),
    kind: over.kind ?? 'work',
    routes: StationRoutes.of({
      stations: (over.passesTo ?? []).map(StationId.of),
    }),
    tools: (over.tools ?? []).map((each) => Tool.of(each)),
  });

const lab = [
  station('backlog', 'Backlog', 0, { kind: 'backlog' }),
  station('glossary', 'Glossary', 1, { passesTo: ['fixes'] }),
  station('heavy', 'Heavy', 2),
  station('fixes', 'Fixes', 3, { tools: ['pull-request'] }),
  station('completed', 'Completed', 4, { kind: 'completed' }),
];

const warningAt = (key: string | null) =>
  maintenanceWarningOf(
    lab,
    lineMaintenanceOf(lab, MaintenancePolicy.withDefaults({ station: key })),
  );

describe('maintenanceWarningOf', () => {
  it('says through which station a maintenance station that hands its tasks on reaches a pull request', () => {
    expect(warningAt('glossary')).toBe(
      "Glossary can't open pull requests; its fixes reach one only through Fixes.",
    );
  });

  it('says when no station on the way can open one, as on a line stored before the rule', () => {
    expect(warningAt('heavy')).toBe(
      "Heavy can't open pull requests, nor can any station it hands to.",
    );
  });

  it('says nothing of a station that opens pull requests, or of a line with maintenance off', () => {
    expect(warningAt('fixes')).toBeNull();
    expect(
      maintenanceWarningOf(
        lab,
        lineMaintenanceOf(
          lab,
          MaintenancePolicy.withDefaults({ station: 'heavy', enabled: false }),
        ),
      ),
    ).toBeNull();
  });
});

describe('stationDeliveriesOf', () => {
  it('says for each work station how its maintenance task reaches a pull request', () => {
    expect(
      stationDeliveriesOf(lab).map((each) => [
        each.station.key.value,
        each.delivers,
        each.note !== null,
      ]),
    ).toEqual([
      ['glossary', 'passing-on', true],
      ['heavy', 'never', true],
      ['fixes', 'itself', false],
    ]);
  });
});
