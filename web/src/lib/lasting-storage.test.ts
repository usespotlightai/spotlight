import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { askForLastingStorage } from '@/lib/lasting-storage';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

const browserWith = (lasting: boolean) => {
  const persist = vi.fn(async () => true);
  vi.stubGlobal('navigator', {
    storage: { persisted: async () => lasting, persist },
  });

  return persist;
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('asking the browser to keep the storage', () => {
  it('asks once, and again after a month', async () => {
    const persist = browserWith(false);

    await askForLastingStorage(() => NOW);
    await askForLastingStorage(() => NOW + 29 * DAY);
    expect(persist).toHaveBeenCalledTimes(1);

    await askForLastingStorage(() => NOW + 30 * DAY);
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it('does not ask when the browser keeps it already', async () => {
    const persist = browserWith(true);

    await askForLastingStorage(() => NOW);

    expect(persist).not.toHaveBeenCalled();
  });

  it('goes on in a browser that cannot be asked', async () => {
    vi.stubGlobal('navigator', {});

    await expect(askForLastingStorage(() => NOW)).resolves.toBeUndefined();
  });
});
