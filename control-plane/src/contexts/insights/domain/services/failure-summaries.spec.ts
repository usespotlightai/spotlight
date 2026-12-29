import { runFailureSummaries } from '@insights/domain/services/failure-summaries';
import { endedRecord, factsWith } from '@insights/runs.fake-spec';
import { describe, expect, it } from 'vitest';

describe('runFailureSummaries', () => {
  it('names the time-out of every run that timed out, whether it failed, ran out of tries or was cancelled before a retry', () => {
    const facts = factsWith([
      endedRecord('run_1', { ending: 'failed', failure: 'exited' }),
      endedRecord('run_2', { ending: 'failed', failure: 'timed-out' }),
      endedRecord('run_3', { ending: 'exhausted', failure: 'timed-out' }),
      endedRecord('run_4', { ending: 'cancelled', failure: 'timed-out' }),
    ]);

    expect(runFailureSummaries(facts)).toEqual([
      {
        failure: 'timed-out',
        runs: 3,
        runIds: ['run_2', 'run_3', 'run_4'],
      },
      { failure: 'exited', runs: 1, runIds: ['run_1'] },
    ]);
  });

  it('leaves out a run that ran out of tries for another reason, and a cancelled one', () => {
    const facts = factsWith([
      endedRecord('run_1', { ending: 'exhausted', failure: 'runner-lost' }),
      endedRecord('run_2', { ending: 'cancelled' }),
      endedRecord('run_3', { ending: 'completed' }),
    ]);

    expect(runFailureSummaries(facts)).toEqual([]);
  });
});
