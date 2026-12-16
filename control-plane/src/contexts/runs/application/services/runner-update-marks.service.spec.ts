import type { RunJournalPort } from '@runs/application/ports/run-journal.port';
import { RunnerUpdateMarks } from '@runs/application/services/runner-update-marks.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-16T18:40:00.000Z');

describe('RunnerUpdateMarks', () => {
  it('marks the attempt each waiting run starts next, once per replaced sandbox', async () => {
    const appendControlPlaneEntry = vi.fn().mockResolvedValue({
      seq: -1_000_000,
      type: 'runner.updated',
      at: NOW,
      inserted: true,
    });
    const next = RunAttempt.of(RunId.of('run_1'), 170);

    await new RunnerUpdateMarks(
      partial<RunJournalPort>({ appendControlPlaneEntry }),
    ).moved([partial<Run>({ attempt: next })], 'sandbox_7', NOW);

    expect(appendControlPlaneEntry).toHaveBeenCalledWith(
      next,
      { type: 'runner.updated', at: NOW },
      'runner.updated:sandbox_7',
    );
  });
});
