import { EverySoOften } from '@shared-kernel/application/services/every-so-often';
import { describe, expect, it } from 'vitest';

const HOUR = 60;

const at = (minute: number): Date =>
  new Date(Date.UTC(2026, 11, 25, 10) + minute * 60_000);

const triedAt = async (
  cutShort: (minute: number) => boolean,
  until = 2 * HOUR,
) => {
  const hourly = new EverySoOften(HOUR * 60_000);
  const tried: number[] = [];

  for (let minute = 0; minute <= until; minute += 0.5) {
    await hourly
      .run(at(minute), async () => {
        tried.push(minute);
        if (cutShort(minute)) {
          throw new Error('cut short');
        }
      })
      .catch(() => undefined);
  }

  return tried;
};

describe('work that is due every so often', () => {
  it('runs at once, and then once in each period', async () => {
    expect(await triedAt(() => false)).toEqual([0, 60, 120]);
  });

  it('runs again a minute after it was cut short, later each time, and then after a whole period', async () => {
    expect(await triedAt((minute) => minute < 3)).toEqual([0, 1, 3, 63]);
  });

  it('waits no longer than a whole period, however often it was cut short', async () => {
    expect(await triedAt(() => true, 4 * HOUR)).toEqual([
      0, 1, 3, 7, 15, 31, 63, 123, 183,
    ]);
  });

  it('runs a minute later again when it is cut short after it once was not', async () => {
    expect(
      await triedAt((minute) => minute < 3 || (minute > 3 && minute < 64)),
    ).toEqual([0, 1, 3, 63, 64]);
  });

  it('lets through what cut it short', async () => {
    const failed = new Error('cut short');

    await expect(
      new EverySoOften(1_000).run(at(0), () => Promise.reject(failed)),
    ).rejects.toBe(failed);
  });
});
