import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StillTrying } from '@/components/shell/layout/StillTrying';
import { STILL_TRYING_AFTER_MS } from '@/hooks/useStillTrying';

const unanswered = () =>
  Object.assign(new Error('Failed to fetch'), {
    sentRequest: { method: 'GET', path: '/api/teams/t/runs', status: null },
  });

const answered500 = () =>
  Object.assign(new Error('Internal Server Error'), {
    sentRequest: { method: 'GET', path: '/api/teams/t/runs', status: 500 },
  });

function Page({ read }: { read: () => Promise<string> }) {
  useQuery({
    queryKey: ['runs'],
    queryFn: read,
    retry: true,
    retryDelay: 60_000,
  });

  return <StillTrying />;
}

const shownOn = (read: () => Promise<string>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page read={read} />
    </QueryClientProvider>,
  );

const STILL_TRYING = 'Spotlight can’t reach its server. Still trying…';

describe('StillTrying (QA R6-32)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says the server can’t be reached once a page has waited on it a few seconds', async () => {
    shownOn(() => Promise.reject(unanswered()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.queryByText(STILL_TRYING)).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STILL_TRYING_AFTER_MS);
    });

    expect(screen.getByRole('status')).toHaveTextContent(STILL_TRYING);
  });

  it('tries again at once on request', async () => {
    const read = vi.fn(() => Promise.reject(unanswered()));
    shownOn(read);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STILL_TRYING_AFTER_MS + 100);
    });
    const before = read.mock.calls.length;

    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole('button', { name: 'Try now' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(read.mock.calls.length).toBeGreaterThan(before);
  });

  it('says nothing about an error the server answered with', async () => {
    shownOn(() => Promise.reject(answered500()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STILL_TRYING_AFTER_MS + 100);
    });

    expect(screen.queryByText(STILL_TRYING)).not.toBeInTheDocument();
  });
});
