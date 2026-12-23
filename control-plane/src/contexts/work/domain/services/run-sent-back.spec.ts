import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { runSentBackAt } from '@work/domain/services/run-sent-back';
import { describe, expect, it } from 'vitest';

const at = (hour: number) => new Date(Date.UTC(2026, 8, 30, hour));
const run = (
  name: string,
  hour: number,
  ending: { cancelled: boolean; failure: string | null } = {
    cancelled: false,
    failure: null,
  },
) => ({
  runId: RunId.of(name),
  endedAt: at(hour),
  ...ending,
});

describe('runSentBackAt', () => {
  it('is the last run that ended before, in whatever order they are read', () => {
    const runs = [run('run_2', 11), run('run_1', 9), run('run_3', 13)];

    expect(runSentBackAt(runs, at(12))?.runId.value).toBe('run_2');
    expect(runSentBackAt(runs, at(11))?.runId.value).toBe('run_2');
  });

  it('passes over a run that was cancelled before its agent worked', () => {
    expect(
      runSentBackAt(
        [
          run('run_1', 9),
          run('run_2', 11, { cancelled: true, failure: 'cancelled' }),
        ],
        at(12),
      )?.runId.value,
    ).toBe('run_1');
  });

  it('counts a run cancelled while it waited to retry after a time-out', () => {
    expect(
      runSentBackAt(
        [
          run('run_1', 9),
          run('run_2', 11, { cancelled: true, failure: 'timed-out' }),
        ],
        at(12),
      )?.runId.value,
    ).toBe('run_2');
  });

  it('is none when no run had ended', () => {
    expect(runSentBackAt([run('run_1', 13)], at(12))).toBeNull();
  });
});
