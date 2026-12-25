import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { AgentQueued } from '@/components/features/agent/AgentQueued';

vi.mock('@/hooks/api/useRunners', () => ({
  useRunners: () => ({ data: { hosts: [], pools: [], readyToRun: true } }),
}));

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: [{ id: 'codex', name: 'Codex' }] }),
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
      screen.getByText(/^Paused until .+ due to a usage limit\./),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Retry' }),
    ).toHaveAccessibleDescription('Switched accounts?');
  });
});

describe('AgentQueued of a chat that cannot start until something changes', () => {
  it('says why, and keeps to a free runner while the chat only waits its turn', () => {
    const waiting = {
      reason: 'harness-unavailable',
      since: '2026-12-19T09:00:00.000Z',
      quiet: null,
      image: null,
      until: null,
      harness: 'codex',
    } as const;
    const { container, rerender } = render(
      <AgentQueued slug="acme" waiting={waiting} />,
    );

    expect(container).toHaveTextContent(
      /^Queued\. No online host has Codex in the image for this chat\. Add it to the image or start a compatible host\.$/,
    );

    for (const reason of ['hosts-pull', 'no-pool-has-room'] as const) {
      rerender(
        <AgentQueued
          slug="acme"
          waiting={{ ...waiting, reason, harness: null }}
        />,
      );

      expect(container).toHaveTextContent(
        /^Queued\. Waiting for an available runner\.$/,
      );
    }
  });
});
