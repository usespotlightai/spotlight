import { beforeEach, describe, expect, it, vi } from 'vitest';

import { keepCompleteShape } from '@/lib/complete-shape';
import { DATA_SHAPE } from '@/lib/query-cache';
import { returnToSavedVersion } from '@/lib/saved-version';
import { askWorker } from '@/lib/service-worker';

vi.mock('@/lib/service-worker', () => ({ askWorker: vi.fn() }));

const start = async () => {
  const reload = vi.fn();
  await returnToSavedVersion({ location: { reload } });

  return reload;
};

const offline = () =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new TypeError('Failed to fetch'));

beforeEach(() => {
  localStorage.clear();
  vi.mocked(askWorker).mockReset().mockResolvedValue('returned');
});

describe('starting a new version that cannot read the saved data', () => {
  it('opens the version before when there is no connection', async () => {
    keepCompleteShape('2-before');
    offline();

    expect(await start()).toHaveBeenCalledOnce();
    expect(askWorker).toHaveBeenCalledWith(
      { type: 'return-to-shape', shape: '2-before' },
      expect.any(Number),
    );
  });

  it('stays on the new version when the server answers', async () => {
    keepCompleteShape('2-before');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());

    expect(await start()).not.toHaveBeenCalled();
    expect(askWorker).not.toHaveBeenCalled();
  });

  it('opens the version before while the server is down', async () => {
    keepCompleteShape('2-before');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 502 }),
    );

    expect(await start()).toHaveBeenCalledOnce();
  });

  it('stays when the version before is not kept', async () => {
    keepCompleteShape('2-before');
    offline();
    vi.mocked(askWorker).mockResolvedValue('kept');

    expect(await start()).not.toHaveBeenCalled();
  });

  it('asks nothing when its own data is saved', async () => {
    keepCompleteShape(DATA_SHAPE);
    const fetched = offline();

    expect(await start()).not.toHaveBeenCalled();
    expect(fetched).not.toHaveBeenCalled();
  });
});
