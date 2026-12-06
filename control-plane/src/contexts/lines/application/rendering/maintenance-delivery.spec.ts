import {
  applyWarningOf,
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
  it('warns that a maintenance station that only passes tasks on needs a prompt that takes any fix', () => {
    expect(warningAt('glossary')).toBe(
      'Maintenance tasks go to Glossary. Glossary cannot open a pull request itself. Its maintenance tasks reach Fixes, which can, only when its agent passes them on, so its prompt has to let it take on any fix: a narrow prompt refuses them.',
    );
  });

  it('warns that a station from which no pull request opens can never deliver, as on a line stored before the rule', () => {
    expect(warningAt('heavy')).toBe(
      'Maintenance tasks go to Heavy. Heavy cannot open a pull request, and no station it passes to can, so a maintenance task there can never deliver its fix. Name a station that opens pull requests as maintenance.station, or turn maintenance off.',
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

describe('applyWarningOf', () => {
  const applied = (key: string) =>
    applyWarningOf(
      lab,
      lineMaintenanceOf(lab, MaintenancePolicy.withDefaults({ station: key })),
    );

  it('gives a short heads-up naming the station that opens the pull request, for a station that hands its tasks on', () => {
    expect(applied('glossary')).toBe(
      "Heads-up, not an error: Glossary has no pull-request tool, so its maintenance fixes reach a pull request only if its agent hands them to Fixes. Check that Glossary's prompt takes on any fix.",
    );
  });

  it('warns of a station that can never deliver, and says nothing of one that opens pull requests', () => {
    expect(applied('heavy')).toContain('Heavy cannot open a pull request');
    expect(applied('fixes')).toBeNull();
  });
});
