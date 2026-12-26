import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentQueued } from '@/components/features/agent/AgentQueued';
import type { PlatformPool } from '@/hooks/usePlatformPool';

const platformPool = vi.fn<() => PlatformPool | null>(() => null);
const fleetKnown = vi.fn<() => boolean>(() => true);
const readyToRun = vi.fn<() => boolean>(() => true);
const platformPoolOn = vi.fn<() => boolean>(() => false);

vi.mock('@/hooks/usePlatformPool', () => ({
  usePlatformPool: () => platformPool(),
}));

vi.mock('@/hooks/api/useRunners', () => ({
  useRunners: () => ({
    data: fleetKnown()
      ? {
          hosts: [],
          pools: [],
          readyToRun: readyToRun(),
          platformPoolOn: platformPoolOn(),
        }
      : undefined,
  }),
}));

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: [{ id: 'codex', name: 'Codex' }] }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: 'member' } }),
}));

beforeEach(() => {
  platformPool.mockReturnValue(null);
  fleetKnown.mockReturnValue(true);
  readyToRun.mockReturnValue(true);
  platformPoolOn.mockReturnValue(false);
});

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
      /^Queued\. No online host has Codex in the image that this chat uses\. Add it to that image, or start a host that has it\.$/,
    );

    for (const reason of ['hosts-pull', 'no-pool-has-room'] as const) {
      rerender(
        <AgentQueued
          slug="acme"
          waiting={{ ...waiting, reason, harness: null }}
        />,
      );

      expect(container).toHaveTextContent(
        /^Queued\. The agent starts when a runner is free\.$/,
      );
    }
  });
});

describe('AgentQueued of a chat that only the platform pool can take', () => {
  const POOL = {
    name: 'Cloud sandboxes',
    description: 'No setup.',
    path: null,
  };
  const waiting = {
    reason: 'platform-pool-disabled',
    since: '2026-12-19T09:00:00.000Z',
    quiet: null,
    image: null,
    until: null,
    harness: null,
  } as const;

  it('says whom to ask when a workspace turns the pool on itself', () => {
    platformPool.mockReturnValue(POOL);
    const { container } = render(<AgentQueued slug="acme" waiting={waiting} />);

    expect(container).toHaveTextContent(
      /^Queued\. Ask an owner to turn on Cloud sandboxes\.$/,
    );
  });

  it('says so too while no reason is known and nothing can run', () => {
    platformPool.mockReturnValue(POOL);
    readyToRun.mockReturnValue(false);
    const { container } = render(<AgentQueued slug="acme" waiting={null} />);

    expect(container).toHaveTextContent(
      /^Queued\. Ask an owner to turn on Cloud sandboxes\.$/,
    );
  });

  it.each([
    ['while the runners load', () => fleetKnown.mockReturnValue(false)],
    [
      'when the runners say first that the pool is on',
      () => platformPoolOn.mockReturnValue(true),
    ],
  ])('never sends anyone to the operator %s', (_, given) => {
    platformPool.mockReturnValue(POOL);
    given();
    const { container } = render(<AgentQueued slug="acme" waiting={waiting} />);

    expect(container).toHaveTextContent(
      /^Queued\. Ask an owner to turn on Cloud sandboxes\.$/,
    );
  });

  it('does not offer a pool that is on already while no reason is known', () => {
    platformPool.mockReturnValue(POOL);
    readyToRun.mockReturnValue(false);
    platformPoolOn.mockReturnValue(true);
    const { container } = render(<AgentQueued slug="acme" waiting={null} />);

    expect(container).not.toHaveTextContent('Cloud sandboxes');
  });

  it('does not offer the pool to a chat that it cannot take', () => {
    platformPool.mockReturnValue(POOL);
    readyToRun.mockReturnValue(false);
    const { container } = render(
      <AgentQueued
        slug="acme"
        waiting={{ ...waiting, reason: 'no-pool-matches' }}
      />,
    );

    expect(container).not.toHaveTextContent('Cloud sandboxes');
  });
});
