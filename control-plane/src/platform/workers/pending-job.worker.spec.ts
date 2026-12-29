import { BackgroundWork } from '@platform/workers/background-work';
import { PendingJobWorker } from '@platform/workers/pending-job.worker';
import { describe, expect, it, vi } from 'vitest';

const logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const gate = () => {
  let open = (): void => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { open, opened };
};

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
      logger,
    );

    await worker.tick();

    expect(seen).toEqual([true]);
    expect(BackgroundWork.running).toBe(false);
  });

  it('tells the running job to stop, starts none of the jobs after it, and waits for what runs on', async () => {
    const seen: string[] = [];
    const running = gate();
    const worker = new PendingJobWorker(
      [
        {
          name: 'Sweeping',
          processDue: (stopping) => {
            running.open();

            return new Promise((resolve) => {
              stopping.addEventListener('abort', () => {
                seen.push('sweep cut short');
                resolve();
              });
            });
          },
        },
        {
          name: 'Linking',
          processDue: async () => {
            seen.push('linked');
          },
          idle: async () => {
            seen.push('idle');
          },
        },
      ],
      logger,
    );

    const ticking = worker.tick();
    await running.opened;
    await worker.onModuleDestroy();
    await ticking;
    await worker.tick();

    expect(seen).toEqual(['sweep cut short', 'idle']);
  });
});
