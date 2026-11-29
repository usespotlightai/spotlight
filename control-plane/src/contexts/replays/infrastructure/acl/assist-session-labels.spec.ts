import type { LabelledSession } from '@assist/application/ports/assist-session-labels.port';
import { ReplaysSessionLabels } from '@replays/infrastructure/acl/assist-session-labels';
import { describe, expect, it } from 'vitest';

const BASED_ON: LabelledSession['basedOn'] = {
  runId: 'run_1',
  task: 'Incident owners 2/5',
  station: 'Implementation',
};

const labelOf = (purpose: string, basedOn = BASED_ON) =>
  new ReplaysSessionLabels().labelOf({ purpose, key: 'key', basedOn });

describe('ReplaysSessionLabels', () => {
  it('names a judging by the station and task of the replay run it judges, and opens that run', () => {
    expect(labelOf('replays.change-judge')).toEqual({
      title: 'Judging Implementation on “Incident owners 2/5”',
      opens: true,
    });
  });

  it('names a side-by-side judging', () => {
    expect(labelOf('replays.side-by-side-judge')).toEqual({
      title: 'Comparing two runs of Implementation on “Incident owners 2/5”',
      opens: true,
    });
  });

  it('names a judging of a run with no task or station plainly', () => {
    expect(
      labelOf('replays.change-judge', {
        runId: 'run_1',
        task: null,
        station: null,
      })?.title,
    ).toBe('Judging a run');
  });

  it('names no purpose it does not order', () => {
    expect(labelOf('replays.unknown')).toBeNull();
  });
});
