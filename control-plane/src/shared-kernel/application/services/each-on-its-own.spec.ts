import { eachOnItsOwn } from '@shared-kernel/application/services/each-on-its-own';
import { describe, expect, it } from 'vitest';

describe('eachOnItsOwn', () => {
  it('goes on after one that fails, and throws every failure at the end', async () => {
    const done: number[] = [];
    const work = async (item: number) => {
      if (item % 2 === 0) {
        throw new Error(`failed at ${item}`);
      }

      done.push(item);
    };

    await expect(
      eachOnItsOwn([1, 2, 3, 4, 5], work, 'Some failed'),
    ).rejects.toMatchObject({
      message: 'Some failed',
      errors: [new Error('failed at 2'), new Error('failed at 4')],
    });
    expect(done).toEqual([1, 3, 5]);
  });

  it('throws nothing when none fails', async () => {
    await expect(
      eachOnItsOwn([1], async () => {}, 'Some failed'),
    ).resolves.toBeUndefined();
  });
});
