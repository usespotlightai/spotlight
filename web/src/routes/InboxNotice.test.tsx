import { render, screen, within } from '@testing-library/react';
import { act } from 'react';
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GONE_FROM_INBOX } from '@/lib/inbox';
import { InboxNotice } from '@/routes/InboxNotice';

const waiting = vi.fn<() => { id: string }[] | undefined>();
const failing = vi.fn<() => boolean>();
const resolve = vi.fn();

vi.mock('@/hooks/api/useInbox', () => ({
  inboxKeys: { forWorkspace: () => ['inbox'] },
  useInboxNotice: (_slug: string, noticeId: string) => ({
    data: waiting()?.find((each) => each.id === noticeId),
    isPending: waiting() === undefined,
    errorUpdateCount: failing() ? 1 : 0,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/components/features/maintenance/PatternReview', () => ({
  PatternReview: ({ patternId }: { patternId: string }) => (
    <div data-testid="pattern-review">{patternId}</div>
  ),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
  }),
}));

vi.mock('@/hooks/api/useResolveInboxNotice', () => ({
  useResolveInboxNotice: () => ({ mutate: resolve }),
}));

const notice = (over: Record<string, unknown> = {}) => ({
  kind: 'notice',
  id: 'notice_1',
  teamId: 'team_1',
  form: 'ended',
  headline: 'The search for a better Build config stalled',
  points: [
    'Fix the judge’s claims: one requires tests a rename never needs.',
    'Fix the station’s check: it needs a database the runner never starts.',
  ],
  link: 'lines/line_1/stations/station_1',
  linkLabel: 'Open the station',
  externalLink: null,
  askedAt: '2026-08-29T13:00:00.000Z',
  unread: true,
  resolved: false,
  resolvable: true,
  ongoing: false,
  ...over,
});

const noticeAt = (noticeId = 'notice_1') => (
  <MemoryRouter initialEntries={[`/w/acme/inbox/notices/${noticeId}`]}>
    <Routes>
      <Route
        path="/w/:slug/inbox/notices/:noticeId"
        element={<InboxNotice />}
      />
    </Routes>
  </MemoryRouter>
);

const renderNotice = (noticeId = 'notice_1') => render(noticeAt(noticeId));

describe('InboxNotice', () => {
  beforeEach(() => {
    waiting.mockReturnValue([notice()]);
    failing.mockReturnValue(false);
    resolve.mockClear();
  });

  it('keeps the notice’s place while the inbox loads', () => {
    waiting.mockReturnValue(undefined);
    renderNotice();

    expect(screen.getByRole('status')).toHaveAttribute(
      'data-slot',
      'notice-skeleton',
    );
  });

  it('says the notice could not be loaded', () => {
    waiting.mockReturnValue(undefined);
    failing.mockReturnValue(true);
    renderNotice();

    expect(screen.getByText(/Couldn’t load the notice/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeVisible();
  });

  it('says nothing is waiting where the notice is gone', () => {
    renderNotice('notice_gone');

    expect(screen.getByText(GONE_FROM_INBOX)).toBeInTheDocument();
  });

  it('shows its headline and every point, under the team it is about', () => {
    renderNotice();

    const card = screen.getByRole('article', {
      name: 'The search for a better Build config stalled',
    });
    const points = within(card).getByRole('list');
    expect(within(points).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Platform' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
  });

  it('says in one sentence why Spotlight held a judge proposal that only loosens the judge (R11-P3-20)', () => {
    const held =
      'Held: Spotlight read no work people sent back, so it can’t show the looser judge still fails it.';

    waiting.mockReturnValue([
      notice({
        form: 'advice',
        headline: 'Spotlight holds a looser judge for the code-review station',
        points: [
          held,
          'Remove “The note ends with a merge line.”: replays of accepted work failed it 12 times, and no one corrects work for it.',
        ],
        resolvable: false,
      }),
    ]);
    renderNotice();

    const card = screen.getByRole('article', {
      name: 'Spotlight holds a looser judge for the code-review station',
    });
    const [first] = within(within(card).getByRole('list')).getAllByRole(
      'listitem',
    );
    expect(first).toHaveTextContent(held);
  });

  it('opens the page it links to, within its team, by the label it was sent with', () => {
    renderNotice();

    expect(
      screen.getByRole('link', { name: 'Open the station' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1/stations/station_1',
    );
  });

  it('leads first to where to act outside Spotlight, in a new tab, then to its page in the team', () => {
    waiting.mockReturnValue([
      notice({
        externalLink: {
          url: 'https://github.com/acme/config/pull/7',
          label: 'Review the pull request',
        },
      }),
    ]);
    renderNotice();

    const card = screen.getByRole('article');
    const [first, second] = within(card).getAllByRole('link');

    expect(first).toHaveAccessibleName('Review the pull request');
    expect(first).toHaveAttribute(
      'href',
      'https://github.com/acme/config/pull/7',
    );
    expect(first).toHaveAttribute('target', '_blank');
    expect(first).toHaveAttribute('rel', 'noopener noreferrer');
    expect(second).toHaveAccessibleName('Open the station');
  });

  it('lets the team file or dismiss the pattern a pattern notice is about, in the inbox', () => {
    waiting.mockReturnValue([
      notice({
        form: 'pattern',
        link: 'insights?tab=patterns&pattern=pattern_1',
      }),
    ]);
    renderNotice();

    expect(screen.getByTestId('pattern-review')).toHaveTextContent('pattern_1');
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open the station' })).toBeNull();
  });

  it('offers no pattern review on a notice about the whole workspace, since a pattern belongs to a team', () => {
    waiting.mockReturnValue([
      notice({
        form: 'pattern',
        link: 'insights?tab=patterns&pattern=pattern_1',
        teamId: null,
      }),
    ]);
    renderNotice();

    expect(screen.queryByTestId('pattern-review')).toBeNull();
  });

  describe('resolving it on leaving', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const browse = () => {
      const router = createMemoryRouter(
        [
          { path: '/w/:slug/inbox', element: null },
          {
            path: '/w/:slug/inbox/notices/:noticeId',
            element: <InboxNotice />,
          },
        ],
        { initialEntries: ['/w/acme/inbox/notices/notice_1'] },
      );
      render(<RouterProvider router={router} />);
      return (to: string) => act(() => router.navigate(to));
    };

    it('keeps it open while you read it', () => {
      renderNotice();

      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      expect(resolve).not.toHaveBeenCalled();
    });

    it('moves it to resolved once you leave it after reading it', () => {
      const { unmount } = renderNotice();

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      unmount();

      expect(resolve).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledWith({
        slug: 'acme',
        noticeId: 'notice_1',
      });
    });

    it('moves it to resolved when you close the tab after reading it, once', () => {
      const { unmount } = renderNotice();

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      window.dispatchEvent(new Event('pagehide'));
      unmount();

      expect(resolve).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledWith({
        slug: 'acme',
        noticeId: 'notice_1',
      });
    });

    it('keeps it open when you close the tab within a few seconds', () => {
      renderNotice();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      window.dispatchEvent(new Event('pagehide'));

      expect(resolve).not.toHaveBeenCalled();
    });

    it('keeps reading time when the notice refreshes while you read it', () => {
      const { rerender, unmount } = renderNotice();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      waiting.mockReturnValue([notice({ unread: false })]);
      rerender(noticeAt());
      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(resolve).not.toHaveBeenCalled();

      unmount();

      expect(resolve).toHaveBeenCalledTimes(1);
    });

    it('resolves the notice you left when you open the next one', async () => {
      waiting.mockReturnValue([notice(), notice({ id: 'notice_2' })]);
      const go = browse();

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      await go('/w/acme/inbox/notices/notice_2');

      expect(resolve).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledWith({
        slug: 'acme',
        noticeId: 'notice_1',
      });
    });

    it('leaves it open when you leave it within a few seconds', async () => {
      const go = browse();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      await go('/w/acme/inbox');

      expect(resolve).not.toHaveBeenCalled();
    });

    it('leaves it open once you resolve and unresolve it while you read it', () => {
      const { rerender, unmount } = renderNotice();

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      waiting.mockReturnValue([
        notice({ resolved: true, unread: false, resolvable: false }),
      ]);
      rerender(noticeAt());
      waiting.mockReturnValue([notice({ unread: false })]);
      rerender(noticeAt());
      unmount();

      expect(resolve).not.toHaveBeenCalled();
    });

    it('leaves open a notice that you cannot resolve, such as one that resolves itself when its cause ends', () => {
      waiting.mockReturnValue([notice({ resolvable: false })]);
      const { unmount } = renderNotice();

      act(() => {
        vi.advanceTimersByTime(5000);
      });
      unmount();

      expect(resolve).not.toHaveBeenCalled();
    });

    it('leaves open a notice about something that still goes on', () => {
      waiting.mockReturnValue([notice({ ongoing: true })]);
      const { unmount } = renderNotice();

      act(() => {
        vi.advanceTimersByTime(5000);
      });
      unmount();

      expect(resolve).not.toHaveBeenCalled();
    });

    it('leaves a notice already resolved alone', () => {
      waiting.mockReturnValue([
        notice({ resolved: true, unread: false, resolvable: false }),
      ]);
      const { unmount } = renderNotice();

      act(() => {
        vi.advanceTimersByTime(5000);
      });
      unmount();

      expect(resolve).not.toHaveBeenCalled();
    });
  });
});
