import { fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { useTabLinks } from '@/hooks/useTabLinks';
import { tabLinksOutside, tabPathOf } from '@/lib/app-tabs';

const ORIGIN = window.location.origin;

function Links({ openAt }: { openAt: (path: string) => void }) {
  useTabLinks('acme', openAt);

  return (
    <>
      <a href="/w/acme/inbox/task_1?tab=notes">
        <span>The task</span>
      </a>
      <a href="/w/other/inbox">Another workspace</a>
      <a href="https://github.com/acme/api/pull/1">The pull request</a>
      <a href="/w/acme/files/report.pdf" download>
        The report
      </a>
    </>
  );
}

const renderLinks = () => {
  const openAt = vi.fn();
  render(<Links openAt={openAt} />);

  return openAt;
};

describe('tabPathOf', () => {
  it('takes the page of a link in the workspace', () => {
    expect(tabPathOf(`${ORIGIN}/w/acme/runs#step`, ORIGIN, 'acme')).toBe(
      '/w/acme/runs#step',
    );
    expect(tabPathOf('/w/acme', ORIGIN, 'acme')).toBe('/w/acme');
  });

  it.each([
    '/w/acme-labs/inbox',
    '/w/other/inbox',
    'https://example.com/w/acme/inbox',
    '/sign-in',
  ])('refuses %s', (href) => {
    expect(tabPathOf(href, ORIGIN, 'acme')).toBeNull();
  });
});

describe('useTabLinks', () => {
  it('opens a Command-clicked link in the workspace in a Spotlight tab', () => {
    const openAt = renderLinks();

    const event = fireEvent.click(screen.getByText('The task'), {
      metaKey: true,
    });

    expect(event).toBe(false);
    expect(openAt).toHaveBeenCalledExactlyOnceWith(
      '/w/acme/inbox/task_1?tab=notes',
    );
  });

  it('opens a middle-clicked link in a Spotlight tab', () => {
    const openAt = renderLinks();

    fireEvent(
      screen.getByText('The task'),
      new MouseEvent('auxclick', {
        bubbles: true,
        cancelable: true,
        button: 1,
      }),
    );

    expect(openAt).toHaveBeenCalledExactlyOnceWith(
      '/w/acme/inbox/task_1?tab=notes',
    );
  });

  it('leaves plain clicks and other links to the browser', () => {
    const openAt = renderLinks();

    fireEvent.click(screen.getByText('The task'));
    fireEvent.click(screen.getByText('Another workspace'), { metaKey: true });
    fireEvent.click(screen.getByText('The pull request'), { metaKey: true });
    fireEvent.click(screen.getByText('The report'), { metaKey: true });

    expect(openAt).not.toHaveBeenCalled();
  });
});

function InboxLinks({ openAt }: { openAt: (path: string) => void }) {
  useTabLinks('acme', openAt);

  return (
    <MemoryRouter initialEntries={['/w/acme/inbox']}>
      <Routes>
        <Route path="/w/acme/inbox" element={<InboxPage />} />
        <Route path="*" element={<p>Left the inbox</p>} />
      </Routes>
    </MemoryRouter>
  );
}

function InboxPage() {
  return (
    <div {...tabLinksOutside('/w/acme/inbox')}>
      <a href="/w/acme/inbox/notice_2">Another notice</a>
      <Link to="/w/acme/team/team_1/insights?tab=patterns&pattern=pattern_1">
        The pattern
      </Link>
      <a href="https://github.com/acme/api/pull/1">The pull request</a>
      <a href="/w/acme/team/team_1/runs" target="_blank">
        The runs in a window
      </a>
      <div data-link="/w/acme/team/team_1/memory">The memory row</div>
    </div>
  );
}

describe('useTabLinks inside the inbox', () => {
  it('opens a link that leaves the inbox in a Spotlight tab on a plain click', () => {
    const openAt = vi.fn();
    render(<InboxLinks openAt={openAt} />);

    const event = fireEvent.click(screen.getByText('The pattern'));

    expect(event).toBe(false);
    expect(openAt).toHaveBeenCalledExactlyOnceWith(
      '/w/acme/team/team_1/insights?tab=patterns&pattern=pattern_1',
    );
    expect(screen.queryByText('Left the inbox')).toBeNull();
  });

  it('keeps links between inbox entries and links outside Spotlight in place', () => {
    const openAt = vi.fn();
    render(<InboxLinks openAt={openAt} />);

    fireEvent.click(screen.getByText('Another notice'));
    fireEvent.click(screen.getByText('The pull request'));
    fireEvent.click(screen.getByText('The pattern'), { shiftKey: true });

    expect(openAt).not.toHaveBeenCalled();
  });

  it('leaves links with their own target and rows with their own handler alone', () => {
    const openAt = vi.fn();
    render(<InboxLinks openAt={openAt} />);

    const opening = fireEvent.click(screen.getByText('The runs in a window'));
    fireEvent.click(screen.getByText('The memory row'));

    expect(opening).toBe(true);
    expect(openAt).not.toHaveBeenCalled();
  });

  it('opens a Command-clicked link that leaves the inbox in one Spotlight tab', () => {
    const openAt = vi.fn();
    render(<InboxLinks openAt={openAt} />);

    fireEvent.click(screen.getByText('The pattern'), { metaKey: true });

    expect(openAt).toHaveBeenCalledExactlyOnceWith(
      '/w/acme/team/team_1/insights?tab=patterns&pattern=pattern_1',
    );
  });
});
