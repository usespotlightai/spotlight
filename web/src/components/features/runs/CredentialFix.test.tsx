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

const SINCE = '2026-12-11T09:00:00.000Z';

describe('RunRunnerNotice of a run whose credential the model provider rejected (R11-P3-14)', () => {
  it('says so, points to Secrets, and retries the held harnesses', async () => {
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
                      reason: 'rejected-credential',
                      since: SINCE,
                      quiet: null,
                      image: null,
                      until: SINCE,
                      harness: 'claude-code',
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
      'Paused: the model provider rejected the runner’s credential.',
    );
    expect(screen.getByRole('link', { name: 'Open Secrets' })).toHaveAttribute(
      'href',
      '/w/acme/settings/secrets',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(retry).toHaveBeenCalledWith({
      path: { slug: 'acme' },
      body: { harness: 'claude-code' },
      throwOnError: true,
    });
    expect(
      await screen.findByRole('button', { name: 'Retrying' }),
    ).toBeDisabled();
  });
});
