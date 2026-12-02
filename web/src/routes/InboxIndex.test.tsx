import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InboxIndex } from '@/routes/InboxIndex';

const waiting = vi.fn<(...args: unknown[]) => unknown>();
const failing = vi.fn<() => boolean>();
const refetch = vi.fn();

vi.mock('@/hooks/api/useInbox', () => ({
  useInbox: () => ({
    data: failing() ? undefined : waiting(),
    isPending: false,
    errorUpdateCount: failing() ? 1 : 0,
    isFetching: false,
    refetch,
  }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
  }),
}));

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [
      { id: 'line_1', name: 'Delivery', stations: [] },
      { id: 'line_2', name: 'Review', stations: [] },
    ],
  }),
}));

const renderIndex = () =>
  render(
    <MemoryRouter initialEntries={['/w/acme/inbox']}>
      <Routes>
        <Route path="/w/:slug/inbox" element={<InboxIndex />} />
      </Routes>
    </MemoryRouter>,
  );

describe('InboxIndex', () => {
  beforeEach(() => {
    waiting.mockReturnValue([{ id: 'task_1:0' }]);
    failing.mockReturnValue(false);
    refetch.mockClear();
  });

  it('offers a new task beneath a bar of its own', () => {
    const { container } = renderIndex();

    expect(container.querySelector('header')).toBeInTheDocument();
    expect(
      screen.getByText(/Choose an item in the list to open it/),
    ).toBeInTheDocument();
  });

  it('names every kind of item the list holds, not only tasks', () => {
    renderIndex();

    expect(
      screen.getByText(
        'Choose an item in the list to open it. Tasks and chats show what they wait on. Requests ask for your answer or decision. Notices tell you about your team’s work.',
      ),
    ).toBeInTheDocument();
  });

  describe('when nothing is waiting', () => {
    beforeEach(() => {
      waiting.mockReturnValue([]);
    });

    it('says there are no messages', () => {
      renderIndex();

      expect(screen.getByText('Inbox empty')).toBeInTheDocument();
      expect(screen.queryByText(/Choose an item/)).not.toBeInTheDocument();
    });

    it('sends you to the first line to create a task', () => {
      renderIndex();

      expect(
        screen.getByRole('link', { name: 'Create a task' }),
      ).toHaveAttribute('href', '/w/acme/team/team_1/lines/line_1');
    });
  });

  it('says the inbox could not be loaded, and tries again on request', async () => {
    const person = userEvent.setup();
    failing.mockReturnValue(true);
    const { container } = renderIndex();

    expect(container.querySelector('header')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The inbox could not be loaded.',
    );
    expect(screen.queryByText('Inbox empty')).not.toBeInTheDocument();

    await person.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });
});
