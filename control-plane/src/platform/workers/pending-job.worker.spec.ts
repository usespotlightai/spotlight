import { BackgroundWork } from '@platform/workers/background-work';
import { PendingJobWorker } from '@platform/workers/pending-job.worker';
import { describe, expect, it, vi } from 'vitest';

describe('PendingJobWorker', () => {
  it('runs each job’s pass as background work, which live work is not', async () => {
    const seen: boolean[] = [];
    const worker = new PendingJobWorker(
      [
        {
          name: 'Reading',
          processDue: async () => {
            seen.push(BackgroundWork.running);
          },
        },
      ],
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    );

    await worker.tick();

    expect(seen).toEqual([true]);
    expect(BackgroundWork.running).toBe(false);
  });
});
