import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStationCalibration } from '@/hooks/api/useStationCalibration';
import { ANSWER_REPLAYS } from '@/mocks/world/station-calibration';

const read = vi.fn<() => Promise<unknown>>();

vi.mock('@/lib/api', async (original) => ({
  ...(await original()),
  readStationCalibration: () => read(),
}));

const MINUTE = 60_000;

const readsWithin = async (ms: number): Promise<number> => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { unmount } = renderHook(
    () => useStationCalibration('team_1', 'station_1'),
    { wrapper },
  );

  await act(() => vi.advanceTimersByTimeAsync(ms));
  unmount();

  return read.mock.calls.length;
};

describe('useStationCalibration', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    read.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads often while the replay with the answer runs', async () => {
    read.mockResolvedValue({
      data: { measuringReplayId: null, oracle: ANSWER_REPLAYS.running },
    });

    expect(await readsWithin(4 * MINUTE)).toBeGreaterThan(3);
  });

  it('reads seldom once nothing runs', async () => {
    read.mockResolvedValue({
      data: { measuringReplayId: null, oracle: ANSWER_REPLAYS.finished },
    });

    expect(await readsWithin(4 * MINUTE)).toBe(1);
    read.mockClear();
    expect(await readsWithin(6 * MINUTE)).toBe(2);
  });
});
