import {
  Station,
  type StationKind,
} from '@lines/domain/entities/station.entity';
import { changeDeliveryOf } from '@lines/domain/services/change-delivery';
import { StationColor } from '@lines/domain/value-objects/station-color.vo';
import { StationRoutes } from '@lines/domain/value-objects/station-routes.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { describe, expect, it } from 'vitest';

const station = (
  key: string,
  position: number,
  over: {
    kind?: StationKind;
    passesTo?: string[];
    tools?: string[];
  } = {},
) =>
  Station.of({
    id: StationId.of(key),
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: StationColor.of('#a3a8b0'),
    kind: over.kind ?? 'work',
    routes: StationRoutes.of({
      stations: (over.passesTo ?? []).map(StationId.of),
    }),
    tools: (over.tools ?? []).map((each) => Tool.of(each)),
  });

const line = [
  station('backlog', 0, { kind: 'backlog', passesTo: ['spec'] }),
  station('spec', 1, { passesTo: ['implementation'] }),
  station('implementation', 2, { passesTo: ['code-review', 'spec'] }),
  station('code-review', 3, {
    passesTo: ['implementation'],
    tools: ['pull-request'],
  }),
  station('glossary', 4),
  station('triage', 5, { passesTo: ['glossary'], tools: ['open-tasks'] }),
  station('completed', 6, { kind: 'completed' }),
];

const deliveryAt = (key: string) =>
  changeDeliveryOf(line, present(line.find((each) => each.key.value === key)));

describe('changeDeliveryOf', () => {
  it('says a station with the pull-request tool opens the pull request itself', () => {
    expect(deliveryAt('code-review')).toEqual({ kind: 'opens' });
  });

  it('finds the nearest station that opens it along the routes, at any depth', () => {
    expect(deliveryAt('implementation')).toMatchObject({
      kind: 'passes-on',
      opener: { key: { value: 'code-review' } },
    });
    expect(deliveryAt('spec')).toMatchObject({
      kind: 'passes-on',
      opener: { key: { value: 'code-review' } },
    });
  });

  it('says never for a station that passes nowhere, or only to stations that cannot open one, and survives a cycle', () => {
    expect(deliveryAt('glossary')).toEqual({ kind: 'never' });
    expect(deliveryAt('triage')).toEqual({ kind: 'never' });
    expect(
      changeDeliveryOf(
        [
          station('a', 1, { passesTo: ['b'] }),
          station('b', 2, { passesTo: ['a'] }),
        ],
        station('a', 1, { passesTo: ['b'] }),
      ),
    ).toEqual({ kind: 'never' });
  });
});
