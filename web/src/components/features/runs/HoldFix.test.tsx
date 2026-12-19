import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { RunRunnerNotice } from '@/components/features/runs/RunRunnerNotice';
import { retryHeldHarnesses } from '@/lib/api';
import { partial } from '@/test/partial';

vi.mock('@/lib/api', () => ({ retryHeldHarnesses: vi.fn() }));

const retry = vi.mocked(retryHeldHarnesses);

type Retried = Awaited<ReturnType<typeof retryHeldHarnesses>>;

const SINCE = '2026-12-19T09:00:00.000Z';

describe('RunRunnerNotice of a run whose usage limit holds its harness (R11-P3-91)', () => {
  it('offers a retry for after a switch to another account, in one short sentence', async () => {
    retry.mockResolvedValue(partial<Retried>({ data: undefined }));

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/w/acme/runs']}>
          <Routes>
            <Route
              path="/w/:slug/runs"
              element={
                <RunRunnerNotice
                  run={{
                    state: 'queued',
                    waiting: {
                      reason: 'usage-limit',
                      since: SINCE,
                      quiet: null,
                      until: new Date(Date.now() + 60 * 60_000).toISOString(),
                    },
                  }}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      /^Paused: usage limit until .+\. Switched accounts\?Retry$/,
    );
    expect(
      screen.queryByRole('link', { name: 'Fix it in Secrets' }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(retry).toHaveBeenCalledWith({
      path: { slug: 'acme' },
      throwOnError: true,
    });
    expect(
      await screen.findByRole('button', { name: 'Retrying' }),
    ).toBeDisabled();
  });
});
