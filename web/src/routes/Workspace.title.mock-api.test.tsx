import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { inboxPath } from '@/lib/inbox';
import { apiAccessPath } from '@/lib/settings';
import { serveMockApi } from '@/mocks/testing';
import { SLUG } from '@/mocks/world';
import { MockApplication } from '@/stories/MockApplication';
import { quietBrowser } from '@/test/signed-in';

vi.mock('@/hooks/api/useSession', async () => ({
  useSession: (await import('@/test/signed-in')).signedInSession,
}));

const WAIT = { timeout: 5000 };

const announced = (title: string) =>
  screen.findByText(title, { selector: '[role="status"]' }, WAIT);

describe('the window title (QA R6-30)', () => {
  serveMockApi();
  quietBrowser();

  it('names the page and the workspace, and says it to a screen reader', async () => {
    render(<MockApplication at={inboxPath(SLUG)} />);

    await waitFor(() => expect(document.title).toBe('Inbox | Acme'), WAIT);
    expect(await announced('Inbox | Acme')).toBeInTheDocument();
  });

  it('follows the page when another opens in place', async () => {
    render(<MockApplication at={inboxPath(SLUG)} />);
    await waitFor(() => expect(document.title).toBe('Inbox | Acme'), WAIT);

    const [runs] = await screen.findAllByRole('link', { name: 'Runs' }, WAIT);
    await userEvent.click(runs);

    await waitFor(() => expect(document.title).toBe('Runs | Platform'), WAIT);
    expect(await announced('Runs | Platform')).toBeInTheDocument();
  });

  it('names a settings page as one of Settings', async () => {
    render(<MockApplication at={apiAccessPath(SLUG)} />);

    await waitFor(
      () => expect(document.title).toBe('API access | Settings'),
      WAIT,
    );
  });
});
