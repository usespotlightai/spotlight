import { sideBySide } from '@shared-kernel/application/services/side-by-side';
import { describe, expect, it } from 'vitest';

const working = () => {
  const begun: string[] = [];
  const open = new Map<string, () => void>();

  return {
    begun,
    finish: async (item: string) => {
      open.get(item)?.();
      await new Promise((resolve) => setImmediate(resolve));
    },
    work: (item: string) =>
      new Promise<void>((resolve) => {
        begun.push(item);
        open.set(item, resolve);
      }),
  };
};

const groupOf = (item: string): string => item.charAt(0);

describe('sideBySide', () => {
  it('leaves places to the other groups, however much one brings', async () => {
    const { begun, finish, work } = working();
    const done = sideBySide(
      ['a1', 'a2', 'a3', 'a4', 'b1', 'c1'],
      groupOf,
      { inAll: 3, each: 2 },
      work,
    );

    expect(begun).toEqual(['a1', 'a2', 'b1']);
    await finish('b1');
    expect(begun).toEqual(['a1', 'a2', 'b1', 'c1']);
    await finish('c1');
    await finish('a2');
    expect(begun).toEqual(['a1', 'a2', 'b1', 'c1', 'a3']);
    await finish('a1');
    await finish('a3');
    await finish('a4');
    await done;
    expect(begun).toHaveLength(6);
  });

  it('begins nothing more once one throws, waits for those begun, and throws it', async () => {
    const begun: string[] = [];
    const ended: string[] = [];

    await expect(
      sideBySide(
        ['a1', 'b1', 'c1'],
        groupOf,
        { inAll: 2, each: 1 },
        async (item) => {
          begun.push(item);
          if (item === 'a1') {
            throw new Error('down');
          }
          await new Promise((resolve) => setImmediate(resolve));
          ended.push(item);
        },
      ),
    ).rejects.toThrow('down');

    expect(begun).toEqual(['a1', 'b1']);
    expect(ended).toEqual(['b1']);
  });

  it('has nothing to do for no items', async () => {
    await expect(
      sideBySide([], groupOf, { inAll: 2, each: 1 }, async () => {}),
    ).resolves.toBeUndefined();
  });
});
