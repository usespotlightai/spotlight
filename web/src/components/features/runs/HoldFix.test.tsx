import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HoldFix } from '@/components/features/runs/HoldFix';
import { retryHeldHarnesses } from '@/lib/api';
import type { HeldHarness } from '@/lib/run-waiting';
import { partial } from '@/test/partial';

vi.mock('@/lib/api', () => ({ retryHeldHarnesses: vi.fn() }));

const retry = vi.mocked(retryHeldHarnesses);

type Retried = Awaited<ReturnType<typeof retryHeldHarnesses>>;

const UNTIL = '2026-12-19T13:00:00.000Z';
const NEXT_UNTIL = '2026-12-19T14:00:00.000Z';

const limited = (until = UNTIL): HeldHarness => ({
  harness: 'claude-code',
  cause: 'usage-limit',
  until,
});

const client = new QueryClient();

const shown = (node: ReactNode) => (
  <QueryClientProvider client={client}>
    <MemoryRouter>{node}</MemoryRouter>
  </QueryClientProvider>
);

describe('HoldFix of a usage limit (R11-P3-91)', () => {
  beforeEach(() => {
    retry.mockReset();
  });

  it('offers a retry of the held harness for after a switch to another account, in one short sentence', async () => {
    retry.mockResolvedValue(partial<Retried>({ data: undefined }));

    render(shown(<HoldFix slug="acme" held={limited()} />));

    const button = screen.getByRole('button', { name: 'Retry' });

    expect(button).toHaveAccessibleDescription('Switched accounts?');
    expect(
      screen.queryByRole('link', { name: 'Fix it in Secrets' }),
    ).not.toBeInTheDocument();

    await userEvent.click(button);

    expect(retry).toHaveBeenCalledWith({
      path: { slug: 'acme' },
      body: { harness: 'claude-code' },
      throwOnError: true,
    });
    expect(
      await screen.findByRole('button', { name: 'Retrying' }),
    ).toBeDisabled();
  });

  it('offers the retry again once the hold comes back with a new reset', async () => {
    retry.mockResolvedValue(partial<Retried>({ data: undefined }));

    const { rerender } = render(
      shown(<HoldFix slug="acme" held={limited()} />),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Retrying' });

    rerender(shown(<HoldFix slug="acme" held={limited(NEXT_UNTIL)} />));

    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('says to retry later when the last retry met the limit only minutes ago', async () => {
    retry.mockRejectedValue({
      statusCode: 409,
      message: 'The last retry of claude-code met the hold again.',
    });

    render(shown(<HoldFix slug="acme" held={limited()} />));

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(
      await screen.findByRole('button', { name: 'Retry later' }),
    ).toBeEnabled();
  });

  it('offers the retry again when it failed for another reason', async () => {
    retry.mockRejectedValue(new Error('Failed to fetch'));

    render(shown(<HoldFix slug="acme" held={limited()} />));

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled(),
    );
    expect(retry).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('button', { name: 'Retry later' }),
    ).not.toBeInTheDocument();
  });
});
