import { isDeepStrictEqual } from 'node:util';

import { firstOf } from '@shared-kernel/domain/item-at';
import { vi } from 'vitest';

class NotEqualYet extends Error {}

/** Reads two sides again until they are equal, or for as long as it may take. Gives what it read last. */
export const lastOnceEqual = async <Side>(
  read: () => Promise<readonly [Side, Side]>,
  within: { readonly timeout: number; readonly interval: number },
): Promise<readonly [Side, Side]> => {
  const all: (readonly [Side, Side])[] = [];

  try {
    return await vi.waitFor(async () => {
      const sides = await read();
      all.push(sides);

      if (!isDeepStrictEqual(sides[0], sides[1])) {
        throw new NotEqualYet();
      }

      return sides;
    }, within);
  } catch (error) {
    const last = firstOf(all.slice(-1));

    if (error instanceof NotEqualYet && last) {
      return last;
    }
    throw error;
  }
};
