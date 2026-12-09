import {
  Station,
  type StationKind,
} from '@lines/domain/entities/station.entity';
import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
import {
  lineMaintenanceOf,
  maintenanceProblem,
} from '@lines/domain/services/maintenance-station';
import { MaintenancePolicy } from '@lines/domain/value-objects/maintenance-policy.vo';
import { StationColor } from '@lines/domain/value-objects/station-color.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { describe, expect, it } from 'vitest';

const station = (key: string, position: number, kind: StationKind = 'work') =>
  Station.of({
    id: StationId.of(`station_${key}`),
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: StationColor.of('#a3a8b0'),
    kind,
  });

const ends = [
  station('backlog', 0, 'backlog'),
  station('completed', 9, 'completed'),
];

const lineOf = (...work: string[]) => [
  ...ends,
  ...work.map((key, at) => station(key, at + 1)),
];

const settingsOf = (
  stations: readonly Station[],
  written: MaintenancePolicy | null,
) => {
  const {
    policy,
    station: at,
    needsStation,
  } = lineMaintenanceOf(stations, written);

  return { enabled: policy.enabled, station: at?.value ?? null, needsStation };
};

describe('lineMaintenanceOf', () => {
  it('turns maintenance on at the one work station when the line writes no block', () => {
    expect(settingsOf(lineOf('build'), null)).toEqual({
      enabled: true,
      station: 'build',
      needsStation: false,
    });
  });

  it('turns maintenance on at every station when the line has several work stations and no block, and asks for a station for code fixes (R11 F13)', () => {
    expect(settingsOf(lineOf('plan', 'build'), null)).toEqual({
      enabled: true,
      station: null,
      needsStation: true,
    });
  });

  it('turns maintenance off on a line with no work station and no block', () => {
    expect(settingsOf(ends, null)).toEqual({
      enabled: false,
      station: null,
      needsStation: false,
    });
  });

  it('keeps the written block and its named station on a line with several work stations', () => {
    expect(
      settingsOf(
        lineOf('plan', 'build'),
        MaintenancePolicy.withDefaults({ station: 'build', maxOpen: 3 }),
      ),
    ).toEqual({ enabled: true, station: 'build', needsStation: false });
  });

  it('files at the one work station when the written block names none', () => {
    expect(
      settingsOf(
        lineOf('build'),
        MaintenancePolicy.withDefaults({ file: 'automatic' }),
      ),
    ).toEqual({ enabled: true, station: 'build', needsStation: false });
  });

  it('keeps maintenance on when a written block names no station on a line with several work stations', () => {
    expect(
      settingsOf(
        lineOf('plan', 'build'),
        MaintenancePolicy.withDefaults({ maxOpen: 3 }),
      ),
    ).toEqual({ enabled: true, station: null, needsStation: true });
  });

  it('keeps maintenance off when the written block turns it off', () => {
    expect(
      settingsOf(
        lineOf('plan', 'build'),
        MaintenancePolicy.withDefaults({ enabled: false }),
      ),
    ).toEqual({ enabled: false, station: null, needsStation: false });
  });
});

describe('maintenanceProblem', () => {
  it('accepts a written block that names no station on a line with several work stations (R11 F13)', () => {
    expect(
      maintenanceProblem(
        lineOf('plan', 'build'),
        MaintenancePolicy.withDefaults({}),
      ),
    ).toBeNull();
  });

  it('refuses a named station that is not a work station of the line', () => {
    expect(
      maintenanceProblem(
        lineOf('plan', 'build'),
        MaintenancePolicy.withDefaults({ station: 'backlog' }),
      ),
    ).toBeInstanceOf(InvalidMaintenancePolicyError);
  });

  it('accepts a line with no block, whatever its work stations', () => {
    expect(maintenanceProblem(lineOf('plan', 'build'), null)).toBeNull();
  });
});
