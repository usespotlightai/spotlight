import {
  inTurns,
  RecentReads,
} from '@github/infrastructure/github/recent-reads';
import { describe, expect, it } from 'vitest';

describe('RecentReads', () => {
  it('drops the least recently used answer once the kept size passes its capacity', () => {
    const reads = new RecentReads<string>(300, (text) => text.length);

    reads.set('a', 'x'.repeat(50));
    reads.set('b', 'x'.repeat(50));
    reads.get('a');
    reads.set('c', 'x'.repeat(50));

    expect(reads.get('b')).toBeUndefined();
    expect(reads.get('a')).toBe('x'.repeat(50));
    expect(reads.get('c')).toBe('x'.repeat(50));
  });

  it('counts the key of an empty answer, so answers of nothing cannot pile up unbounded', () => {
    const reads = new RecentReads<string | null>(1_000, () => 0);

    for (let at = 0; at < 1_000; at += 1) {
      reads.set(`missing-${at}`, null);
    }

    expect(reads.get('missing-0')).toBeUndefined();
    expect(reads.get('missing-999')).toBeNull();
  });

  it('keeps no answer larger than its capacity', () => {
    const reads = new RecentReads<string>(100, (text) => text.length);

    reads.set('big', 'x'.repeat(200));

    expect(reads.get('big')).toBeUndefined();
  });
});

describe('inTurns', () => {
  it('runs at most the given number at once and keeps the order of the items', async () => {
    let running = 0;
    let most = 0;

    const done = await inTurns([1, 2, 3, 4, 5, 6], 2, async (each) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;

      return each * 10;
    });

    expect(done).toEqual([10, 20, 30, 40, 50, 60]);
    expect(most).toBe(2);
  });

  it('starts no more work once one fails', async () => {
    const started: number[] = [];

    await expect(
      inTurns([1, 2, 3, 4, 5], 1, async (each) => {
        started.push(each);
        if (each === 2) {
          throw new Error('refused');
        }

        return each;
      }),
    ).rejects.toThrow('refused');
    expect(started).toEqual([1, 2]);
  });
});
