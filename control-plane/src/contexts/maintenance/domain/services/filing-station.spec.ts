import { InvalidTaskEditError } from '@maintenance/domain/exceptions/invalid-task-edit.error';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import {
  ensureFilesTask,
  ensureTaskChangeFits,
  ensureTaskTextGiven,
  filingStationOf,
  takesMaintenanceTasks,
} from '@maintenance/domain/services/filing-station';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const BUILD = {
  id: StationId.of('station_build'),
  name: 'Implementation',
  delivers: 'itself' as const,
};

const SPEC = {
  id: StationId.of('station_spec'),
  name: 'Spec',
  delivers: 'itself' as const,
};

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

describe('a station a maintenance task can deliver its fix from (R7-6)', () => {
  const GLOSSARY = {
    id: StationId.of('station_glossary'),
    name: 'Glossary',
    delivers: 'never' as const,
  };
  const TRIAGE = {
    id: StationId.of('station_triage'),
    name: 'Triage',
    delivers: 'passing-on' as const,
  };

  it('refuses a station from which no pull request can open, chosen or named by the line', () => {
    expect(() =>
      filingStationOf(
        { station: BUILD, stations: [GLOSSARY, BUILD] },
        GLOSSARY.id,
      ),
    ).toThrow(
      "The pattern cannot be filed: Glossary can't open pull requests, nor can any station it hands to.",
    );
    expect(() =>
      filingStationOf({ station: GLOSSARY, stations: [GLOSSARY] }, null),
    ).toThrow(PatternNotRoutableError);
  });

  it('takes a station that passes its tasks on to one that opens pull requests', () => {
    expect(
      filingStationOf({ station: BUILD, stations: [TRIAGE, BUILD] }, TRIAGE.id),
    ).toBe(TRIAGE);
  });

  it('is what automatic filing asks of the maintenance station before it files a task there', () => {
    expect(takesMaintenanceTasks(BUILD)).toBe(true);
    expect(takesMaintenanceTasks(TRIAGE)).toBe(true);
    expect(takesMaintenanceTasks(GLOSSARY)).toBe(false);
    expect(takesMaintenanceTasks(null)).toBe(false);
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
