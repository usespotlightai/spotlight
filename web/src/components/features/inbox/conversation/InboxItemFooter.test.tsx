import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InboxItemFooter } from '@/components/features/inbox/conversation/InboxItemFooter';
import type { InboxItem } from '@/lib/inbox';
import { partial } from '@/test/partial';

const taskStation = {
  line: {
    repositories: [],
    stations: [
      { name: 'Backlog', harness: null },
      { name: 'Build', harness: 'codex' },
    ],
  },
  station: { id: 'station_build', name: 'Build' },
  task: {
    id: 'task_1',
    runNotStarted: null,
    startsOver: false,
    configurationChanged: [],
  } as {
    id: string;
    runNotStarted: { harness: string } | null;
    startsOver: boolean;
    configurationChanged: ('image' | 'setup' | 'prompt')[];
  },
};
const startRun = vi.fn();
const startOver = vi.fn();
const stop = vi.fn();

vi.mock('@/hooks/api/useStopRun', () => ({
  useStopRun: () => ({ mutate: stop }),
  useStopInFlight: () => false,
}));

vi.mock('@/hooks/api/useTaskStation', () => ({
  useTaskStation: () => taskStation,
}));

vi.mock('@/hooks/api/useStartTaskRun', () => ({
  useStartTaskRun: () => ({
    mutate: startRun,
    isPending: false,
    isError: false,
    isSuccess: false,
  }),
}));

vi.mock('@/hooks/api/useStartTaskOver', () => ({
  useStartTaskOver: () => ({
    mutate: startOver,
    reset: vi.fn(),
    isPending: false,
    isError: false,
  }),
}));

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: [{ id: 'codex', name: 'Codex' }] }),
}));

vi.mock('@/components/features/stations/FixedAgent', () => ({
  FixedAgent: () => null,
}));

vi.mock('@/components/features/inbox/conversation/InboxComposer', () => ({
  InboxComposer: ({ station }: { station: string }) => <p>Answer {station}</p>,
}));

const ITEM = partial<InboxItem>({
  id: 'task_1:0',
  taskId: 'task_1',
  teamId: 'team_1',
  station: 'Build',
  resolved: false,
  standing: 'assignee',
  answerable: true,
  runId: null,
});

const showing = (
  item: InboxItem = ITEM,
  progress: 'in-progress' | null = null,
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <InboxItemFooter
          slug="acme"
          item={item}
          conversationId="task_1:0"
          progress={progress}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('InboxItemFooter', () => {
  beforeEach(() => {
    startRun.mockReset();
    startOver.mockReset();
    taskStation.task = {
      id: 'task_1',
      runNotStarted: null,
      startsOver: false,
      configurationChanged: [],
    };
  });

  it('offers a follower Stop beside the closed text bar while the run works, as the server lets them stop it', async () => {
    stop.mockReset();
    showing(
      {
        ...ITEM,
        kind: 'task',
        standing: 'following',
        answerable: false,
        runId: 'run_1',
        stoppableByYou: true,
      },
      'in-progress',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

    expect(stop).toHaveBeenCalledWith({ teamId: 'team_1', runId: 'run_1' });
  });

  it.each([
    ['a proposal', 'memories'],
    ['a question that was theirs', null],
  ] as const)(
    'tells a person whom %s does not ask that it is for the team, while the task has no assignee who can act',
    (_what, form) => {
      showing({
        ...ITEM,
        kind: 'task',
        standing: null,
        answerable: false,
        parts: [partial<InboxItem['parts'][number]>({ form, open: true })],
      });

      expect(
        screen.getByText('Only team members can reply here.'),
      ).toBeInTheDocument();
    },
  );

  it('tells a person who sees the alert of a colleague that it is for the assignee', () => {
    showing({
      ...ITEM,
      kind: 'task',
      standing: null,
      answerable: false,
      parts: [
        partial<InboxItem['parts'][number]>({ form: 'alert', open: true }),
      ],
    });

    expect(
      screen.getByText('Only the assignee can reply here.'),
    ).toBeInTheDocument();
  });

  it('offers a follower no Stop where the server does not let them stop the run', () => {
    showing(
      {
        ...ITEM,
        kind: 'task',
        standing: 'following',
        answerable: false,
        runId: 'run_1',
        stoppableByYou: false,
      },
      'in-progress',
    );

    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('says to a follower that a station without an agent reads no answer, and how to continue', () => {
    showing({
      ...ITEM,
      kind: 'task',
      station: 'Backlog',
      standing: 'following',
      answerable: false,
    });

    expect(screen.getByRole('textbox')).toHaveAttribute(
      'aria-placeholder',
      'Backlog has no agent to process your reply. Move the task to a station with an agent to continue.',
    );
  });

  it('says to a follower that a station with an agent reads the answer', () => {
    showing({
      ...ITEM,
      kind: 'task',
      standing: 'following',
      answerable: false,
    });

    expect(screen.getByRole('textbox')).toHaveAttribute(
      'aria-placeholder',
      'Build is reviewing your reply…',
    );
  });

  it('shows only the text bar while the run of the station can start', () => {
    showing();

    expect(screen.getByText('Answer Build')).toBeInTheDocument();
    expect(
      screen.queryByRole('status', { name: 'The run did not start' }),
    ).not.toBeInTheDocument();
  });

  it('says why the run did not start, above the text bar, and tries again', async () => {
    taskStation.task = {
      ...taskStation.task,
      runNotStarted: { harness: 'codex' },
    };
    showing();

    expect(
      screen.getByRole('status', { name: 'The run did not start' }),
    ).toHaveTextContent(
      'Couldn’t start Codex at Build. Change the station’s agent and try again.',
    );
    expect(screen.getByText('Answer Build')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(startRun).toHaveBeenCalledWith({
      teamId: 'team_1',
      taskId: 'task_1',
    });
  });

  it('says answering continues the old run when the line changed, and starts over once confirmed', async () => {
    taskStation.task = {
      id: 'task_1',
      runNotStarted: null,
      startsOver: true,
      configurationChanged: ['image', 'setup'],
    };
    showing();

    expect(
      screen.getByRole('status', {
        name: 'The line’s configuration changed',
      }),
    ).toHaveTextContent(
      'The runner image and a repository’s setup changed after this run started. Replying continues the original run.',
    );
    expect(screen.getByText('Answer Build')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Start over' }));

    expect(
      await screen.findByRole('dialog', {
        name: 'Start over at Build?',
      }),
    ).toHaveTextContent(
      'The conversation, installed tools and running processes don’t',
    );
    expect(startOver).not.toHaveBeenCalled();

    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Start over',
      }),
    );

    expect(startOver).toHaveBeenCalledWith(
      { teamId: 'team_1', taskId: 'task_1' },
      expect.anything(),
    );
  });

  it('says nothing of the configuration while the run was started on it as it is', () => {
    taskStation.task = {
      id: 'task_1',
      runNotStarted: null,
      startsOver: true,
      configurationChanged: [],
    };
    showing();

    expect(
      screen.queryByRole('status', {
        name: 'The line’s configuration changed',
      }),
    ).not.toBeInTheDocument();
  });
});
