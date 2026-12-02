import { InvalidTaskEditError } from '@maintenance/domain/exceptions/invalid-task-edit.error';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import {
  ensureFilesTask,
  ensureTaskChangeFits,
  ensureTaskTextGiven,
  filingStationOf,
} from '@maintenance/domain/services/filing-station';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const BUILD = { id: StationId.of('station_build'), name: 'Implementation' };

const SPEC = { id: StationId.of('station_spec'), name: 'Spec' };

describe('the station a maintenance task is filed at', () => {
  it('is the maintenance station of the line when nobody chose one', () => {
    expect(
      filingStationOf({ station: BUILD, stations: [SPEC, BUILD] }, null),
    ).toBe(BUILD);
  });

  it('is the work station a person chose on the line', () => {
    expect(
      filingStationOf({ station: BUILD, stations: [SPEC, BUILD] }, SPEC.id),
    ).toBe(SPEC);
    expect(
      filingStationOf({ station: null, stations: [SPEC, BUILD] }, SPEC.id),
    ).toBe(SPEC);
  });

  it('is never a station off the line, nor missing', () => {
    expect(() =>
      filingStationOf(
        { station: BUILD, stations: [BUILD] },
        StationId.of('station_review'),
      ),
    ).toThrow(PatternNotRoutableError);
    expect(() =>
      filingStationOf({ station: null, stations: [BUILD] }, null),
    ).toThrow(PatternNotRoutableError);
  });
});

describe('changing a maintenance task before it is filed', () => {
  it('is only for a pattern that goes to a task', () => {
    expect(() => ensureFilesTask('task')).not.toThrow();
    expect(() => ensureFilesTask('search')).toThrow(PatternNotRoutableError);
    expect(() => ensureTaskChangeFits('task', true)).not.toThrow();
    expect(() => ensureTaskChangeFits('team', false)).not.toThrow();
    expect(() => ensureTaskChangeFits('team', true)).toThrow(
      PatternNotRoutableError,
    );
  });

  it('refuses a blank title or description, and takes none as no change', () => {
    expect(() =>
      ensureTaskTextGiven({ title: null, description: null }),
    ).not.toThrow();
    expect(() =>
      ensureTaskTextGiven({ title: 'Fix it', description: 'Why' }),
    ).not.toThrow();
    expect(() =>
      ensureTaskTextGiven({ title: ' ', description: null }),
    ).toThrow(InvalidTaskEditError);
    expect(() => ensureTaskTextGiven({ title: null, description: '' })).toThrow(
      InvalidTaskEditError,
    );
  });
});
