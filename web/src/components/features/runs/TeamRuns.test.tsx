import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TeamRuns } from '@/components/features/runs/TeamRuns';
import type { TeamRun } from '@/lib/run';

const runs = vi.fn<(...args: unknown[]) => unknown>();
const failing = vi.fn<() => boolean>();
const refetch = vi.fn();
const older = vi.fn<(...args: unknown[]) => unknown>();
const load = vi.fn();

vi.mock('@/hooks/api/useStopRun', () => ({
  useStopRun: () => ({ mutate: () => {} }),
  useStopInFlight: () => false,
}));

vi.mock('@/hooks/api/useTeamRuns', () => ({
  useTeamRuns: () => ({
    data: runs(),
    isPending: runs() === undefined,
    errorUpdateCount: failing() ? 1 : 0,
    isFetching: false,
    refetch,
    more: { available: older(), loading: false, failed: false, load },
  }),
}));

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [{ id: 'line_1', name: 'Delivery', stations: [] }],
  }),
}));

const run = (
  id: string,
  taskTitle: string,
  review: TeamRun['review'],
  waitingForYou = review?.state === 'pending',
): TeamRun => ({
  id,
  driver: 'line',
  state: 'completed',
  progress: null,
  attempt: 1,
  exitCode: 0,
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  harness: 'claude-code',
  image: null,
  ranOn: null,
  waiting: null,
  station: null,
  review,
  waitingForYou,
  yourMessage: waitingForYou ? 'answer' : 'message',
  stoppableByYou: true,
  taskId: `task_${id}`,
  taskTitle,
  taskDescription: null,
});

const pending = run('run_1', 'Fix the login bug', {
  state: 'pending',
  conversationId: 'conv_1',
});
const answered = run('run_2', 'Tidy the settings page', {
  state: 'answered',
  conversationId: 'conv_2',
});
const unreviewed = run('run_3', 'Upgrade the harness', null);
const someoneElses = run(
  'run_4',
  'Rotate the signing key',
  { state: 'pending', conversationId: 'conv_4' },
  false,
);

function Address() {
  return <p title="Address">{useLocation().search}</p>;
}

const searched = () =>
  new URLSearchParams(screen.getByTitle('Address').textContent);

const showing = (search = '') =>
  render(
    <MemoryRouter initialEntries={[`/w/acme/team/team_1/runs${search}`]}>
      <TeamRuns slug="acme" teamId="team_1" />
      <Address />
    </MemoryRouter>,
  );

const filter = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  localStorage.clear();
  runs.mockReturnValue([pending, answered, unreviewed]);
  failing.mockReturnValue(false);
  older.mockReturnValue(false);
  load.mockClear();
  refetch.mockClear();
});

describe('TeamRuns', () => {
  it('shows every run under All by default', () => {
    showing();

    expect(filter('All')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Fix the login bug')).toBeInTheDocument();
    expect(screen.getByText('Tidy the settings page')).toBeInTheDocument();
    expect(screen.getByText('Upgrade the harness')).toBeInTheDocument();
  });

  it('narrows to runs with a pending review under Waiting for you', async () => {
    showing();

    await userEvent.click(filter('Waiting for you'));

    expect(filter('Waiting for you')).toHaveAttribute('aria-current', 'page');
    expect(filter('All')).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Fix the login bug')).toBeInTheDocument();
    expect(
      screen.queryByText('Tidy the settings page'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Upgrade the harness')).not.toBeInTheDocument();
  });

  it('leaves out a run whose question waits for someone else', async () => {
    runs.mockReturnValue([pending, someoneElses]);
    showing();

    await userEvent.click(filter('Waiting for you'));

    expect(screen.getByText('Fix the login bug')).toBeInTheDocument();
    expect(
      screen.queryByText('Rotate the signing key'),
    ).not.toBeInTheDocument();
  });

  it('says so when nothing is waiting for you', async () => {
    runs.mockReturnValue([answered, unreviewed]);
    showing();

    await userEvent.click(filter('Waiting for you'));

    expect(screen.getByText('Nothing is waiting for you')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Show all runs' }),
    );

    expect(filter('All')).toHaveAttribute('aria-current', 'page');
  });

  it('reads older runs by itself under Waiting for you', async () => {
    runs.mockReturnValue([answered, unreviewed]);
    older.mockReturnValue(true);
    showing();

    await userEvent.click(filter('Waiting for you'));

    expect(load).toHaveBeenCalled();
    expect(
      screen.queryByText('Nothing is waiting for you'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Show more' }),
    ).not.toBeInTheDocument();
  });

  it('offers no Show more under Waiting for you', async () => {
    older.mockReturnValue(true);
    showing();

    await userEvent.click(filter('Waiting for you'));

    expect(screen.getByText('Fix the login bug')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Show more' }),
    ).not.toBeInTheDocument();
  });

  it('reads older runs on request', async () => {
    older.mockReturnValue(true);
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));

    expect(load).toHaveBeenCalled();
  });

  it('offers no older runs once every run is read', () => {
    showing();

    expect(
      screen.queryByRole('button', { name: 'Show more' }),
    ).not.toBeInTheDocument();
  });

  it('keeps Waiting for you in the address (QA R6-49)', async () => {
    showing();

    await userEvent.click(filter('Waiting for you'));

    expect(searched().get('filter')).toBe('waiting-for-you');
  });

  it('opens on the filter in the address, over the one left on', async () => {
    const { unmount } = showing();
    await userEvent.click(filter('Waiting for you'));
    unmount();

    showing('?filter=all');

    expect(filter('All')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Upgrade the harness')).toBeInTheDocument();
  });

  it('opens a link to Waiting for you on that filter', () => {
    showing('?filter=waiting-for-you');

    expect(filter('Waiting for you')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByText('Upgrade the harness')).not.toBeInTheDocument();
  });

  it('keeps the filter a link opened on for the next visit without one', () => {
    const { unmount } = showing('?filter=waiting-for-you');
    unmount();

    showing();

    expect(filter('Waiting for you')).toHaveAttribute('aria-current', 'page');
  });

  it('comes back on the filter it was left on', async () => {
    const { unmount } = showing();

    await userEvent.click(filter('Waiting for you'));
    unmount();
    showing();

    expect(filter('Waiting for you')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByText('Upgrade the harness')).not.toBeInTheDocument();
  });

  it('keeps the shape of a run while they load, with the filters already there', () => {
    runs.mockReturnValue(undefined);
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading the runs' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument();
    expect(screen.queryByText('No runs yet')).not.toBeInTheDocument();
  });

  it('says the runs could not be loaded, and tries again on request', async () => {
    runs.mockReturnValue(undefined);
    failing.mockReturnValue(true);
    showing();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Runs could not be loaded.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'All' }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });

  it('keeps the runs it has when a later refresh fails', () => {
    failing.mockReturnValue(true);
    showing();

    expect(screen.getByText('Fix the login bug')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers no filters before anything has been run', () => {
    runs.mockReturnValue([]);
    showing();

    expect(screen.getByText('No runs yet')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'All' }),
    ).not.toBeInTheDocument();
  });

  it('sends you to the team’s first line to create a task when nothing has run', () => {
    runs.mockReturnValue([]);
    showing();

    expect(screen.getByRole('link', { name: 'Create a task' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1',
    );
  });
});
