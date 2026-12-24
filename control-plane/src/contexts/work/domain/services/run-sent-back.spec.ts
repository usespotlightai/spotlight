import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { runSentBackAt } from '@work/domain/services/run-sent-back';
import { describe, expect, it } from 'vitest';

const at = (hour: number) => new Date(Date.UTC(2026, 8, 30, hour));
const run = (name: string, hour: number, onlyCancelled = false) => ({
  runId: RunId.of(name),
  endedAt: at(hour),
  onlyCancelled,
});

describe('runSentBackAt', () => {
  it('is the last run that ended before, in whatever order they are read', () => {
    const runs = [run('run_2', 11), run('run_1', 9), run('run_3', 13)];

    expect(runSentBackAt(runs, at(12))?.runId.value).toBe('run_2');
    expect(runSentBackAt(runs, at(11))?.runId.value).toBe('run_2');
  });

  it('passes over a run that only a cancellation ended', () => {
    expect(
      runSentBackAt([run('run_1', 9), run('run_2', 11, true)], at(12))?.runId
        .value,
    ).toBe('run_1');
  });

  it('is none when no run had ended', () => {
    expect(runSentBackAt([run('run_1', 13)], at(12))).toBeNull();
  });
});
