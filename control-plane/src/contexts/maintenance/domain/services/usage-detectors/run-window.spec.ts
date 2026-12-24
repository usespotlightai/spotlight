import {
  countFrom,
  countThrough,
} from '@maintenance/domain/services/usage-detectors/run-window';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const runs = ['run_1', 'run_2', 'run_3', 'run_4'].map((id) => ({
  runId: RunId.of(id),
}));

describe('the runs around a window', () => {
  it('counts from its first run on, that one included', () => {
    expect(countFrom(runs, { runId: RunId.of('run_2') })).toBe(3);
  });

  it('counts up to its last run, that one included', () => {
    expect(countThrough(runs, { runId: RunId.of('run_3') })).toBe(3);
  });
});
