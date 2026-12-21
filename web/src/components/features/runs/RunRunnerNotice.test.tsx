import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';

import { RunRunnerNotice } from '@/components/features/runs/RunRunnerNotice';

describe('RunRunnerNotice of a run whose usage limit holds its harness (R11-P3-91)', () => {
  it('says until when, and offers a retry for after a switch to another account', () => {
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
                      since: '2026-12-19T09:00:00.000Z',
                      quiet: null,
                      image: null,
                      until: new Date(Date.now() + 60 * 60_000).toISOString(),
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
      /^Paused: usage limit until .+\./,
    );
    expect(
      screen.getByRole('button', { name: 'Retry' }),
    ).toHaveAccessibleDescription('Switched accounts?');
  });
});
