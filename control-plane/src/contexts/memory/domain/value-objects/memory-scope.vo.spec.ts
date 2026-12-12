import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { TouchedContext } from '@memory/domain/value-objects/run-context';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const API = Repository.of('acme/api');

const touchedContext = (touched: string[] = []): TouchedContext => ({
  teamId: TEAM,
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
  repositories: [API],
  touched: touched.map((path) => ({
    repository: API,
    path: MemoryPath.of(path),
  })),
});

const aboutPaths = (paths: string[]) =>
  MemoryScope.of({
    teamId: TEAM,
    repository: API,
    paths: paths.map(MemoryPath.of),
  });

describe('MemoryScope', () => {
  it('matches the file a path remembered with its clone or memory folder in it is about', () => {
    for (const stored of [
      'api/src/uploads',
      'repositories/acme/api/src/uploads',
      'src/acme/api/src/uploads',
      'src/src/uploads',
      'src/api/src/uploads',
      'src/uploads/api/src/uploads',
    ]) {
      expect(
        aboutPaths([stored]).matches(touchedContext(['src/uploads/retry.ts'])),
      ).toBe(true);
    }
    expect(
      aboutPaths(['src/uploads']).matches(touchedContext(['uploads/retry.ts'])),
    ).toBe(false);
    expect(
      aboutPaths(['api']).matches(touchedContext(['src/uploads/retry.ts'])),
    ).toBe(false);
    expect(
      aboutPaths(['lib/api/src/uploads']).matches(
        touchedContext(['src/uploads/retry.ts']),
      ),
    ).toBe(false);
  });

  it('matches a run context through a folder that contains a touched file', () => {
    expect(
      aboutPaths(['src/uploads']).matches(
        touchedContext(['src/uploads/retry.ts']),
      ),
    ).toBe(true);
    expect(
      aboutPaths(['src/uploads/retry.ts']).matches(
        touchedContext(['src/uploads/retry.ts']),
      ),
    ).toBe(true);
  });

  it('never matches through a path that only begins the same way', () => {
    expect(
      aboutPaths(['src/uploads']).matches(
        touchedContext(['src/uploadsX/a.ts']),
      ),
    ).toBe(false);
  });

  it('never matches a run context that touched nothing it is about', () => {
    expect(aboutPaths(['src/uploads']).matches(touchedContext())).toBe(false);
  });

  it('ranks paths, then a station, then a line, then a repository, then the team', () => {
    const specificity = [
      aboutPaths(['src']),
      MemoryScope.of({
        teamId: TEAM,
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      MemoryScope.of({ teamId: TEAM, lineId: LineId.of('line_1') }),
      MemoryScope.of({ teamId: TEAM, repository: API }),
      MemoryScope.of({ teamId: TEAM }),
    ].map((each) => each.specificity);

    expect(specificity).toEqual([4, 3, 2, 1, 0]);
  });

  it('stands at a station for the team, its line and the station itself, not another line or station', () => {
    const line = LineId.of('line_1');
    const station = StationId.of('station_1');
    const at = (scope: { lineId?: LineId; stationId?: StationId }) =>
      MemoryScope.of({ teamId: TEAM, ...scope }).appliesAtStation(
        line,
        station,
      );

    expect(at({})).toBe(true);
    expect(at({ lineId: line })).toBe(true);
    expect(at({ lineId: line, stationId: station })).toBe(true);
    expect(at({ lineId: LineId.of('line_2') })).toBe(false);
    expect(at({ lineId: line, stationId: StationId.of('station_2') })).toBe(
      false,
    );
  });

  it('overlaps a scope it shares a place with, not another line or team', () => {
    const line = MemoryScope.of({ teamId: TEAM, lineId: LineId.of('line_1') });

    expect(MemoryScope.of({ teamId: TEAM }).overlaps(line)).toBe(true);
    expect(line.overlaps(aboutPaths(['src']))).toBe(true);
    expect(
      line.overlaps(
        MemoryScope.of({ teamId: TEAM, lineId: LineId.of('line_2') }),
      ),
    ).toBe(false);
    expect(line.overlaps(MemoryScope.of({ teamId: TeamId.of('team_2') }))).toBe(
      false,
    );
  });
});
