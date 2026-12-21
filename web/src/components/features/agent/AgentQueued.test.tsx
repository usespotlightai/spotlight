import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { AgentQueued } from '@/components/features/agent/AgentQueued';

vi.mock('@/hooks/api/useRunners', () => ({
  useRunners: () => ({ data: { hosts: [], pools: [], readyToRun: true } }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: 'member' } }),
}));

describe('AgentQueued of a chat whose usage limit holds its harness (R11-P3-91)', () => {
  it('says until when, and offers a retry for after a switch to another account', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AgentQueued
            slug="acme"
            waiting={{
              reason: 'usage-limit',
              since: '2026-12-19T09:00:00.000Z',
              quiet: null,
              image: null,
              until: new Date(Date.now() + 60 * 60_000).toISOString(),
              harness: 'claude-code',
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      screen.getByText(/^Paused: usage limit until .+\./),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Retry' }),
    ).toHaveAccessibleDescription('Switched accounts?');
  });
});
