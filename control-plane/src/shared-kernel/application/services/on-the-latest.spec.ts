import { onTheLatest } from '@shared-kernel/application/services/on-the-latest';
import { describe, expect, it } from 'vitest';

const STALE = new Error('changed meanwhile');

const isStale = (error: unknown) => error === STALE;

describe('deciding on the latest', () => {
  it('decides once when nobody else writes', async () => {
    let decided = 0;

    expect(await onTheLatest(isStale, async () => (decided += 1))).toBe(1);
    expect(decided).toBe(1);
  });

  it('decides again on what another writer saved in between', async () => {
    let stored = 'before';
    const read: string[] = [];

    const answer = await onTheLatest(isStale, async () => {
      const seen = stored;
      read.push(seen);

      if (seen === 'before') {
        stored = 'after';
        throw STALE;
      }

      return `on ${seen}`;
    });

    expect(answer).toBe('on after');
    expect(read).toEqual(['before', 'after']);
  });

  it('gives up with the conflict after three tries', async () => {
    let decided = 0;

    await expect(
      onTheLatest(isStale, async () => {
        decided += 1;
        throw STALE;
      }),
    ).rejects.toBe(STALE);
    expect(decided).toBe(3);
  });

  it('passes on any other failure at once, as a refusal on what is there by then', async () => {
    const refused = new Error('is resolved');
    let decided = 0;

    await expect(
      onTheLatest(isStale, async () => {
        decided += 1;
        throw decided === 1 ? STALE : refused;
      }),
    ).rejects.toBe(refused);
    expect(decided).toBe(2);
  });
});
